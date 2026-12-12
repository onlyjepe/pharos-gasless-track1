// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "forge-std/Test.sol";
import "../src/TargetedSponsor.sol";

// Boundary tests for TargetedSponsor. Every rule in the contract gets
// one test that passes and the matching one that fails, so a reviewer can
// see each boundary fire on its own. Nothing here needs a live chain,
// it all runs on a local fork of nothing.
//
// The entry point under test is willPay, the ISponsor function the chain
// calls for a sponsored tx. The context it takes is the EIP
// PaymentContext (chainId, sender, nonce, gasLimit, maxFeePerGas,
// maxPriorityFeePerGas, calls, payerData), and the fee rules are checked
// against the voucher carried in payerData.
contract TargetedSponsorTest is Test {
    TargetedSponsor sponsor;

    // Make these look like real addresses, not 0x1, 0x2. Easier to read
    // in traces and in the event logs.
    address origin = makeAddr("origin");
    address target = makeAddr("target");
    address token = makeAddr("fee-token");
    bytes4 method = bytes4(keccak256("mint(uint256)"));

    function setUp() public {
        sponsor = new TargetedSponsor();

        sponsor.setAllowed(target, method, true);
        sponsor.setFeeCurrency(token, true);
        sponsor.setFeeBounds(0.001 ether, 0.01 ether);
        sponsor.setMaxGas(300_000);
        sponsor.setQuota(origin, 0.1 ether);
    }

    // A valid voucher, the starting point for every test. Each test tweaks
    // one field to break exactly one rule, so the failure reason is honest.
    function validVoucher() internal view returns (TargetedSponsor.Voucher memory) {
        return TargetedSponsor.Voucher({
            origin: origin,
            feeCurrency: token,
            feeAmount: 0.002 ether,
            gasLimit: 150_000,
            expiry: uint64(block.timestamp + 1 hours),
            nonce: 1,
            salt: keccak256("request-1"),
            metadata: hex"1234abcd"
        });
    }

    // A valid EIP PaymentContext carrying the voucher in payerData, with
    // one call to DemoTarget-style mint on the allowlisted target.
    function validCtx() internal view returns (TargetedSponsor.PaymentContext memory) {
        TargetedSponsor.Voucher memory v = validVoucher();
        TargetedSponsor.Call[] memory calls = new TargetedSponsor.Call[](1);
        calls[0] = TargetedSponsor.Call({
            to: target,
            value: 0,
            data: abi.encodeWithSelector(method, 1)
        });
        return TargetedSponsor.PaymentContext({
            chainId: block.chainid,
            sender: origin,
            nonce: 1,
            gasLimit: 150_000,
            maxFeePerGas: 10 gwei,
            maxPriorityFeePerGas: 1 gwei,
            calls: calls,
            payerData: abi.encode(v)
        });
    }

    // Same as validCtx but the voucher is built from the given fields, so
    // a test can break exactly one voucher rule.
    function ctxWithVoucher(TargetedSponsor.Voucher memory v) internal view returns (TargetedSponsor.PaymentContext memory) {
        TargetedSponsor.Call[] memory calls = new TargetedSponsor.Call[](1);
        calls[0] = TargetedSponsor.Call({
            to: target,
            value: 0,
            data: abi.encodeWithSelector(method, 1)
        });
        return TargetedSponsor.PaymentContext({
            chainId: block.chainid,
            sender: origin,
            nonce: uint64(v.nonce),
            gasLimit: 150_000,
            maxFeePerGas: 10 gwei,
            maxPriorityFeePerGas: 1 gwei,
            calls: calls,
            payerData: abi.encode(v)
        });
    }

    function test_validSponsorshipChargesQuota() public {
        TargetedSponsor.PaymentContext memory ctx = validCtx();
        TargetedSponsor.Voucher memory v = validVoucher();

        vm.expectEmit(true, true, true, true, address(sponsor));
        emit TargetedSponsor.Sponsored(origin, target, method, v);

        assertTrue(sponsor.willPay(ctx));

        assertEq(sponsor.quotaOf(origin), 0.098 ether);
        assertEq(sponsor.spentOf(origin), v.feeAmount);
        assertTrue(sponsor.used(keccak256(abi.encode(v.origin, v.nonce, v.salt))));
    }

    function test_willPaySelectorIsEIP() public view {
        // The chain calls willPay by selector. If this is wrong the
        // contract is not a sponsor at all, so pin it down.
        assertEq(TargetedSponsor.willPay.selector, bytes4(0x1e0cf379));
    }

    function test_supportsInterface() public view {
        assertTrue(sponsor.supportsInterface(0x01ffc9a7)); // ERC-165 itself
        assertTrue(sponsor.supportsInterface(0x1e0cf379)); // ISponsor
        assertFalse(sponsor.supportsInterface(0xffffffff)); // invalid, must be false
        assertFalse(sponsor.supportsInterface(0x12345678)); // anything else, false
    }

    function test_rejectsWrongChain() public {
        TargetedSponsor.PaymentContext memory ctx = validCtx();
        ctx.chainId = block.chainid + 1;

        vm.expectRevert(TargetedSponsor.BadChain.selector);
        sponsor.willPay(ctx);
    }

    function test_rejectsNoCalls() public {
        TargetedSponsor.PaymentContext memory ctx = validCtx();
        ctx.calls = new TargetedSponsor.Call[](0);

        vm.expectRevert(TargetedSponsor.BadCalls.selector);
        sponsor.willPay(ctx);
    }

    function test_rejectsTwoCalls() public {
        TargetedSponsor.PaymentContext memory ctx = validCtx();
        TargetedSponsor.Call[] memory calls = new TargetedSponsor.Call[](2);
        calls[0] = ctx.calls[0];
        calls[1] = ctx.calls[0];
        ctx.calls = calls;

        vm.expectRevert(TargetedSponsor.BadCalls.selector);
        sponsor.willPay(ctx);
    }

    function test_rejectsUnknownTarget() public {
        TargetedSponsor.PaymentContext memory ctx = validCtx();
        ctx.calls[0].to = makeAddr("stranger");

        vm.expectRevert(TargetedSponsor.TargetNotAllowed.selector);
        sponsor.willPay(ctx);
    }

    function test_rejectsUnknownMethod() public {
        TargetedSponsor.PaymentContext memory ctx = validCtx();
        ctx.calls[0].data = abi.encodeWithSelector(bytes4(keccak256("burn(uint256)")), 1);

        vm.expectRevert(TargetedSponsor.MethodNotAllowed.selector);
        sponsor.willPay(ctx);
    }

    function test_rejectsBadFeeCurrency() public {
        TargetedSponsor.Voucher memory v = validVoucher();
        v.feeCurrency = makeAddr("other-token");

        vm.expectRevert(TargetedSponsor.FeeCurrencyNotAllowed.selector);
        sponsor.willPay(ctxWithVoucher(v));
    }

    function test_rejectsFeeBelowMinimum() public {
        TargetedSponsor.Voucher memory v = validVoucher();
        v.feeAmount = 0.001 ether - 1;

        vm.expectRevert(TargetedSponsor.FeeTooLow.selector);
        sponsor.willPay(ctxWithVoucher(v));
    }

    function test_rejectsFeeAboveMaximum() public {
        TargetedSponsor.Voucher memory v = validVoucher();
        v.feeAmount = 0.01 ether + 1;

        vm.expectRevert(TargetedSponsor.FeeTooHigh.selector);
        sponsor.willPay(ctxWithVoucher(v));
    }

    function test_rejectsExpiredVoucher() public {
        TargetedSponsor.Voucher memory v = validVoucher();
        v.expiry = uint64(block.timestamp - 1);

        vm.expectRevert(TargetedSponsor.Expired.selector);
        sponsor.willPay(ctxWithVoucher(v));
    }

    function test_rejectsGasAboveMaximum() public {
        TargetedSponsor.PaymentContext memory ctx = validCtx();
        ctx.gasLimit = 300_001;

        vm.expectRevert(TargetedSponsor.GasTooHigh.selector);
        sponsor.willPay(ctx);
    }

    function test_rejectsVoucherGasAboveMaximum() public {
        TargetedSponsor.Voucher memory v = validVoucher();
        v.gasLimit = 300_001;

        vm.expectRevert(TargetedSponsor.GasTooHigh.selector);
        sponsor.willPay(ctxWithVoucher(v));
    }

    function test_rejectsOriginMismatch() public {
        TargetedSponsor.Voucher memory v = validVoucher();
        v.origin = makeAddr("someone-else");

        vm.expectRevert(TargetedSponsor.OriginMismatch.selector);
        sponsor.willPay(ctxWithVoucher(v));
    }

    function test_rejectsEmptyPayerData() public {
        TargetedSponsor.PaymentContext memory ctx = validCtx();
        ctx.payerData = "";

        vm.expectRevert(TargetedSponsor.BadVoucher.selector);
        sponsor.willPay(ctx);
    }

    function test_rejectsReplay() public {
        TargetedSponsor.PaymentContext memory ctx = validCtx();
        sponsor.willPay(ctx);

        vm.expectRevert(TargetedSponsor.Replay.selector);
        sponsor.willPay(ctx);

        // The replay must not charge twice.
        assertEq(sponsor.spentOf(origin), 0.002 ether);
        assertEq(sponsor.quotaOf(origin), 0.098 ether);
    }

    function test_rejectsOverQuota() public {
        TargetedSponsor.Voucher memory v = validVoucher();
        sponsor.setQuota(origin, v.feeAmount - 1);

        vm.expectRevert(TargetedSponsor.QuotaExceeded.selector);
        sponsor.willPay(ctxWithVoucher(v));

        // A failed sponsorship charges nothing and marks nothing used.
        assertEq(sponsor.spentOf(origin), 0);
        assertFalse(sponsor.used(keccak256(abi.encode(v.origin, v.nonce, v.salt))));
    }

    function test_quotaAddsUpAcrossSponsorships() public {
        TargetedSponsor.PaymentContext memory ctx = validCtx();
        sponsor.willPay(ctx);

        TargetedSponsor.Voucher memory v = validVoucher();
        v.nonce = 2;
        v.feeAmount = 0.003 ether;
        sponsor.willPay(ctxWithVoucher(v));

        assertEq(sponsor.spentOf(origin), 0.005 ether);
        assertEq(sponsor.quotaOf(origin), 0.095 ether);
    }

    function test_exactLimitsStillPass() public {
        TargetedSponsor.Voucher memory v = validVoucher();
        v.feeAmount = 0.001 ether; // exactly the minimum
        v.gasLimit = 300_000; // exactly the maximum
        v.expiry = uint64(block.timestamp); // expires right now, still good
        TargetedSponsor.PaymentContext memory ctx = ctxWithVoucher(v);
        ctx.gasLimit = 300_000; // exactly the maximum
        sponsor.willPay(ctx);

        v.nonce++;
        v.feeAmount = 0.01 ether; // exactly the maximum
        sponsor.setQuota(origin, v.feeAmount);
        sponsor.willPay(ctxWithVoucher(v));

        assertEq(sponsor.quotaOf(origin), 0);
        assertEq(sponsor.spentOf(origin), 0.011 ether);
    }

    function test_onlyOwnerCanConfigure() public {
        vm.prank(origin);
        vm.expectRevert(TargetedSponsor.NotOwner.selector);
        sponsor.setAllowed(target, method, false);

        vm.prank(origin);
        vm.expectRevert(TargetedSponsor.NotOwner.selector);
        sponsor.setFeeCurrency(token, false);

        vm.prank(origin);
        vm.expectRevert(TargetedSponsor.NotOwner.selector);
        sponsor.setFeeBounds(0, 1);

        vm.prank(origin);
        vm.expectRevert(TargetedSponsor.NotOwner.selector);
        sponsor.setMaxGas(1);

        vm.prank(origin);
        vm.expectRevert(TargetedSponsor.NotOwner.selector);
        sponsor.setQuota(origin, 1);
    }

    function test_badFeeBoundsRevert() public {
        vm.expectRevert(TargetedSponsor.BadFeeBounds.selector);
        sponsor.setFeeBounds(2, 1);
    }
}
