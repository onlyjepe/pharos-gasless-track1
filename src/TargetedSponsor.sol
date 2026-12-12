// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

// TargetedSponsor — a sponsor contract for Pharos native sponsored txs.
//
// The idea is simple: this contract pays gas, but only for calls it was
// configured to pay for. Anything else gets rejected and the caller eats
// the cost themselves. That is the whole point, a sponsor without rules is
// just an open wallet.
//
// How it plugs in: a sponsored tx (type 0x53) names this contract as its
// payer. The chain calls willPay with the tx's PaymentContext and asks
// "will you pay for this?" This contract answers by running its rules.
// If they all pass it records the charge against the origin's quota and
// emits the context in an event, so the fee attribution is on-chain and
// anyone can check it.
//
// The PaymentContext here is the one from the Pharos sponsored-tx EIP
// (PharosNetwork/pharos-proposal, proposals/sponsored_transaction.md).
// It carries the chain id, the sender, the nonce, the gas limit and fee
// caps, one call (target, value, data), and payerData. The payerData holds
// the challenge's own voucher: origin, feeCurrency, feeAmount, gasLimit,
// expiry, nonce, salt, metadata. That voucher is what the fee rules
// (currency, bounds, expiry, replay, quota) are checked against.
//
// One thing to know about the trust model: anyone can call willPay. That
// is fine because the chain only invokes it for a tx the origin actually
// signed. The origin's signature is checked by the chain before this
// contract ever sees the context, so a stranger cannot burn someone
// else's quota by submitting contexts for them.
contract TargetedSponsor {
    // One call inside a PaymentContext: where the tx is going, how much
    // native value it carries, and the calldata.
    struct Call {
        address to;
        uint256 value;
        bytes data;
    }

    // The EIP PaymentContext. This is the struct the chain passes to
    // willPay, and the one the interface id is built from. Note the
    // types: nonce and gasLimit are uint64, not uint256. Get that wrong
    // and the willPay selector changes, and the chain will not find it.
    struct PaymentContext {
        uint256 chainId;
        address sender;
        uint64 nonce;
        uint64 gasLimit;
        uint256 maxFeePerGas;
        uint256 maxPriorityFeePerGas;
        Call[] calls;
        bytes payerData;
    }

    // The challenge voucher, carried inside PaymentContext.payerData as
    // plain ABI encoding. The sponsor checks the fee rules against it.
    struct Voucher {
        address origin;
        address feeCurrency;
        uint256 feeAmount;
        uint256 gasLimit;
        uint64 expiry;
        uint256 nonce;
        bytes32 salt;
        bytes metadata;
    }

    // willPay selector and the ISponsor interface id, both 0x1e0cf379.
    // ERC-165 id for IERC165 itself is 0x01ffc9a7.
    bytes4 private constant WILLPAY = 0x1e0cf379;
    bytes4 private constant ERC165_ID = 0x01ffc9a7;

    error TargetNotAllowed();
    error MethodNotAllowed();
    error FeeCurrencyNotAllowed();
    error FeeTooLow();
    error FeeTooHigh();
    error Expired();
    error GasTooHigh();
    error Replay();
    error QuotaExceeded();
    error NotOwner();
    error BadFeeBounds();
    error BadChain();
    error BadCalls();
    error BadVoucher();
    error OriginMismatch();

    address public immutable owner;

    uint256 public minFee;
    uint256 public maxFee = type(uint256).max;
    uint256 public maxGas = type(uint256).max;

    // target -> method selector -> allowed. Both have to be on the list.
    // targets tracks which addresses we sponsor at all, so a rejected call
    // fails with the right reason: wrong target vs wrong method on a
    // target we do sponsor. That distinction matters when you are reading
    // a failed tx and trying to figure out which rule fired.
    mapping(address => bool) public targets;
    mapping(address => mapping(bytes4 => bool)) public allowed;
    mapping(address => bool) public feeCurrencies;

    // quota left per origin, and how much each origin has spent so far.
    mapping(address => uint256) private quotaLeft;
    mapping(address => uint256) private spent;

    // keccak256(origin, nonce, salt) -> already seen. Same voucher twice
    // is a replay, even if everything else about it is fine.
    mapping(bytes32 => bool) public used;

    // The full voucher goes in the event, with the sender and target.
    // That is how the fee attribution gets proven later: receipt + event
    // + balances, no off-chain promises.
    event Sponsored(
        address indexed sender,
        address indexed target,
        bytes4 indexed selector,
        Voucher voucher
    );

    constructor() {
        owner = msg.sender;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    // ERC-165. The registry probes this when the sponsor's vault is
    // funded, and the chain relies on it to know this is a sponsor.
    // True for ERC-165 itself and for ISponsor (willPay only), false
    // for the invalid interface and everything else.
    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        if (interfaceId == ERC165_ID) return true;
        if (interfaceId == WILLPAY) return true;
        return false;
    }

    // The SponsorRegistry. The sponsor's vault lives here, and the vault
    // has a max gas price (P) that caps what a sponsored tx may charge.
    // A fresh vault starts with P at zero, which rejects every tx, so
    // the owner sets P once after funding the vault. The registry reads
    // the caller, so this contract calls it for its own vault.
    address public constant REGISTRY = 0x6971878D08a820dCd2ac83a879752788aDE4F6C5;

    error RegistryCallFailed();

    // --- config, owner only ---

    // Set this sponsor's vault max gas price in the registry. Must be at
    // least the base fee, or no sponsored tx can pass admission.
    function setVaultMaxGasPrice(uint256 price) external onlyOwner {
        (bool ok, ) = REGISTRY.call(abi.encodeWithSelector(0xd2fa635e, price));
        if (!ok) revert RegistryCallFailed();
    }

    function setAllowed(address target, bytes4 selector, bool ok) external onlyOwner {
        allowed[target][selector] = ok;
        if (ok) targets[target] = true;
    }

    function setFeeCurrency(address token, bool ok) external onlyOwner {
        feeCurrencies[token] = ok;
    }

    function setFeeBounds(uint256 low, uint256 high) external onlyOwner {
        if (low > high) revert BadFeeBounds();
        minFee = low;
        maxFee = high;
    }

    function setMaxGas(uint256 limit) external onlyOwner {
        maxGas = limit;
    }

    function setQuota(address origin, uint256 amount) external onlyOwner {
        quotaLeft[origin] = amount;
    }

    // --- reads ---

    function quotaOf(address origin) external view returns (uint256) {
        return quotaLeft[origin];
    }

    function spentOf(address origin) external view returns (uint256) {
        return spent[origin];
    }

    // --- the sponsorship check, called by the chain ---

    // willPay is the ISponsor entry point. The chain calls it with the
    // tx's PaymentContext, sender as caller, zero value, depth 1. It
    // returns true when the sponsor agrees to pay, and reverts with a
    // specific error when it does not. A revert is an authorization
    // failure per the EIP, and it keeps the failure reason visible when
    // you simulate the call, which is how the boundary tests tell the
    // rules apart.
    function willPay(PaymentContext calldata ctx) external returns (bool) {
        // The context has to be for this chain, and it has to carry
        // exactly one call. The EIP fixes one call per sponsored tx.
        if (ctx.chainId != block.chainid) revert BadChain();
        if (ctx.calls.length != 1) revert BadCalls();

        Call calldata call = ctx.calls[0];
        if (call.data.length < 4) revert BadCalls();
        bytes4 selector = bytes4(call.data[:4]);

        // The call itself has to be one we agreed to sponsor.
        if (!targets[call.to]) revert TargetNotAllowed();
        if (!allowed[call.to][selector]) revert MethodNotAllowed();

        // The gas limit the tx asks for has to fit under our cap.
        if (ctx.gasLimit > maxGas) revert GasTooHigh();

        // The voucher carries the fee rules. It must decode cleanly and
        // it must belong to the sender, or someone could spend another
        // account's quota by replaying their voucher.
        Voucher memory v = _decodeVoucher(ctx.payerData);
        if (v.origin != ctx.sender) revert OriginMismatch();

        // The fee has to be in a currency we accept, and inside the band
        // we quoted. Too low and the sponsor would be underpaid, too high
        // and someone is trying to drain the quota in one tx.
        if (!feeCurrencies[v.feeCurrency]) revert FeeCurrencyNotAllowed();
        if (v.feeAmount < minFee) revert FeeTooLow();
        if (v.feeAmount > maxFee) revert FeeTooHigh();

        // Stale vouchers are dead. Note the > here: a voucher that
        // expires exactly at this block is still good, it only dies after.
        if (block.timestamp > v.expiry) revert Expired();
        if (v.gasLimit > maxGas) revert GasTooHigh();

        // Replay protection comes before the quota check on purpose. A
        // replayed voucher should fail as a replay, not as "out of
        // quota", so the failure reason tells the truth about what
        // went wrong.
        bytes32 key = keccak256(abi.encode(v.origin, v.nonce, v.salt));
        if (used[key]) revert Replay();
        if (v.feeAmount > quotaLeft[v.origin]) revert QuotaExceeded();

        spent[v.origin] += v.feeAmount;
        quotaLeft[v.origin] -= v.feeAmount;
        used[key] = true;

        emit Sponsored(ctx.sender, call.to, selector, v);
        return true;
    }

    // Decode the voucher from payerData. It is plain ABI encoding of the
    // Voucher struct, so abi.decode does the work. A short or malformed
    // payload reverts here as BadVoucher instead of a raw decode error.
    function _decodeVoucher(bytes calldata data) internal pure returns (Voucher memory v) {
        if (data.length == 0) revert BadVoucher();
        v = abi.decode(data, (Voucher));
    }
}
