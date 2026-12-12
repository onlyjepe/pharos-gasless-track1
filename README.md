# Gasless on Pharos — Track 1: TargetedSponsor

A custom `willPay` policy contract for the Build Gasless on Pharos
Developer Challenge (Atlantic Testnet, Dec 7–17, 2026). It sponsors
type `0x53` transactions for a fixed set of targets, with a per-user
fee quota, a fee band, a gas cap, and a voucher check — and it proves
each boundary the challenge asks for with on-chain evidence.

Network: Pharos Atlantic Testnet, chain ID 688689.
Explorer: https://atlantic.pharosscan.xyz
RPC used: https://atlantic.dplabs-internal.com

## What is deployed

| Contract | Address | Tx |
|---|---|---|
| TargetedSponsor (v3, current) | `0xe0b197c761645145E46da9cdEc6b257977C8b53C` | `0x4986edddb48bd7a2a0ed6b67e85f6e56095ed1dce01b3ed6c98c75fd660aadfc` |
| FeeToken (FEE, 18 decimals) | `0x40bB2Df078b35C29C2D9bda66A81142724114469` | `0xeb1f7be734f606853c7858bb45d63c254ec9b1f76a1ff3ae99a80f19f38822ce` |
| DemoTarget | `0xd06dB5794b87CB44e68Ac9a17bcFBa096BaDF32d` | `0x78d52c4cfc1cf11156babbb98e82c4de9bdc48e0002e93e604ae4e1ff4ae1c32` |

Official sponsors used for the warmup and the base round:

| Sponsor | Address |
|---|---|
| Warmup (permissionless FaucetSponsor) | `0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356` |
| Core (TargetedSponsor) | `0x78e4F60a08118F57b63f063bAC296cC38a4adA66` |
| SponsorRegistry | `0x6971878D08a820dCd2ac83a879752788aDE4F6C5` |

Superseded: v1 `0xC7eC961d985cF57BE5621E617182ddfF28e244E5` (no willPay),
v2 `0x23A8D7248DBB9c877eBd6cF08715Ec1d97548204` (vault still holds
0.05 PHRS, to be withdrawn).

## The policy

`src/TargetedSponsor.sol` implements `willPay(PaymentContext)`
(selector `0x1e0cf379`) plus ERC-165. A sponsored transaction is
approved only when all of these hold:

- the call target and function selector are allowlisted
  (DemoTarget `mint(uint256)`, selector `0xa0712d68`);
- the fee currency is the FEE token;
- the voucher fee is inside the band 0.001–0.01 FEE;
- gas is at or under the 300,000 cap, per call and per voucher;
- the voucher has not expired and has not been used before
  (replay is rejected);
- the sender still has quota (0.1 FEE each for accounts A and B,
  0 for account C);
- the voucher origin matches the sender.

It does **not** assume the sender holds no native PHRS. Fee is paid in
FEE from the sender's quota; gas is settled from the sponsor vault
through the SponsorRegistry.

The voucher carried in `payerData` is ABI-encoded
`(origin, feeCurrency, feeAmount, gasLimit, expiry, nonce, salt,
metadata)`. That encoding is our reading of the challenge's eight-field
voucher list; the Discord Quickstart would confirm it.

## Accounts

- A `0xcE41b643CaBc5Ac7E3B4906e2eD58b07Aed3A174` — authorized, fixed quota
- B `0x6590bB2efC600eD62a18c1043AbD582B69aBe330` — authorized, own fixed quota
- C `0x2eCDD99F788066b5267db9Fd0B87D9E5D5bdf321` — zero quota, the fail case

Each arrived with 0.019979 PHRS. No private keys are in this repo.
Scripts take a key file path as an argument; never commit one.

## Boundary evidence

Full table with transaction hashes, receipts and balance comparisons:
[`evidence/BOUNDARY-EVIDENCE.md`](evidence/BOUNDARY-EVIDENCE.md).
Raw snapshots: [`evidence/`](evidence/).

| Check | Status | Evidence |
|---|---|---|
| B1 — sponsored tx from an unactivated account | Done (Dec 10) | Chain rejected it, errcode 80004 `INVALID_ACCOUNT_ADDRESS`; throwaway stayed at 0 PHRS, nonce 0 |
| B2 — sponsored tx approved with no native PHRS | Done (Dec 7) | Sim B, 0 PHRS, mint approved through the warmup sponsor |
| B3 — application revert | Done (Dec 9) | Real C, FeeToken mint as non-owner, tx `0x1156da…8500`, status 0, sponsor still paid the gas |
| B4 — payer balance before/after | Done (Dec 9–10) | Snapshots around every case; sender PHRS unchanged by sponsored txs |
| B5 — sponsor vault insufficient funds | Done (Dec 9) | v3 vault below the registry water level, errcode 164, at 0.20 / 0.25 / 0.325 PHRS |
| B6 — willPay rejects a tx over the max fee | **Pending funding** | Policy proven by simulation (`test_rejectsFeeAboveMaximum` + `simulate-willpay.cjs`); the live run waits for the challenge funding pool to lift the v3 vault above the water level |

## Fee attribution (what the evidence shows)

- A valid sponsored transaction costs the sender 0 gas. Real A and B
  each minted once through the warmup sponsor (gasUsed 83,316) and
  their PHRS did not move.
- An application-level revert still charges the sponsor: real C's
  reverted mint used 62,449 gas and the sender's PHRS was unchanged
  before and after (4,937,684,999,958,685 wei both times).
- A transaction the chain rejects before inclusion costs nobody
  anything: the three v3 control attempts and the B1 attempt left
  sender balances, quota and minted counts untouched.

## Reproduce it

### Contract tests

```shell
forge test
```

22 tests, including the willPay selector, ERC-165, and every rejection
above (wrong chain, no calls, two calls, unknown target, unknown
method, bad fee currency, fee below/above the band, expired voucher,
gas above the cap, origin mismatch, empty payerData, replay,
over-quota, owner-only config).

Note: `forge script` fails against the Atlantic RPC
(`PARAM_VERIFY_ERROR` on the simulation path). The live deploy used
`forge create --broadcast` plus `cast send`; `script/Deploy.s.sol`
records the same steps.

### Boundary scripts (Node, ethers 6)

```shell
cd scripts
npm install
```

- `node sponsored.cjs` — self-test of the 0x53 builder against the
  spec test vector (digests, raw tx, hash, sender recovery all match).
- `node send-warmup.cjs <keyFile> [mintArg]` — sponsored mint through
  the permissionless warmup sponsor (empty payerData).
- `node send-warmup-reject.cjs <keyFile>` — the intentionally rejected
  request: FeeToken mint as a non-owner, reverts on-chain.
- `node send.cjs <keyFile> <case>` — sponsored tx naming v3 as payer,
  with an ABI-encoded voucher. Cases: `control`, `badCurrency`,
  `lowFee`, `highFee` (B6: fee 0.02 FEE, above the 0.01 max),
  `expired`, `overGas`, `revert0`.
- `node collect-evidence.cjs <label>` — read-only B4 snapshot: block,
  PHRS/nonce/FEE/minted/quota for A/B/C, PHRS + registry vault balance
  for each sponsor. Run before and after each case.
- `node concurrent.cjs <keyFile>` — 10 concurrent sponsored txs.
- `node simulate-willpay.cjs` — off-chain willPay checks for each
  voucher case (control true, each bad case reverts with its error).

`<keyFile>` is a path to a file holding one `0x`-prefixed private key.
Keep key files out of git (see `.gitignore`).

## Known limits, stated plainly

- The v3 vault holds 0.325 PHRS and sits below the registry water
  level (official sponsors hold ~1,000 PHRS each). Until the challenge
  funding pool tops it up, no live transaction can name v3 as payer,
  so B6 and the v3 control/concurrency runs are simulation-only.
  Topping up further from testnet funds was stopped after three
  failed levels; the funding mechanism is being confirmed with the
  challenge team.
- `DemoTarget.mint` never reverts (it only adds to a mapping and
  emits), so `mint(0)` cannot serve as the application-revert case.
  B3 uses the FeeToken mint revert instead.
- The voucher encoding is our best reading of the challenge page, not
  a confirmed spec.
