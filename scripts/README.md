# Boundary scripts

Node scripts (ethers 6.17.0) for the Pharos Track 1 boundary checks.
Run from this directory:

```shell
npm install
```

Every send script takes a key file as its first argument: a file
holding one `0x`-prefixed private key. Key files are never committed
(see `../.gitignore`). `collect-evidence.cjs` reads no keys.

- `sponsored.cjs` — the type `0x53` transaction builder. Run it
  directly to self-test against the spec test vector (payer digest,
  sender digest, raw tx, hash and sender recovery all match).
- `send-warmup.cjs <keyFile> [mintArg]` — sponsored mint through the
  permissionless warmup sponsor, empty payerData. Used for B1, B2
  and the Step 1 warmup.
- `send-warmup-reject.cjs <keyFile>` — the intentionally rejected
  request: FeeToken mint as a non-owner, reverts on-chain (B3).
- `send.cjs <keyFile> <case>` — sponsored tx naming our v3 sponsor as
  payer, with an ABI-encoded voucher in payerData. Cases: `control`,
  `badCurrency`, `lowFee`, `highFee` (B6: fee 0.02 FEE, above the
  0.01 max), `expired`, `overGas`, `revert0`.
- `collect-evidence.cjs <label>` — read-only B4 snapshot: block,
  PHRS/nonce/FEE/minted/quota for accounts A/B/C, PHRS + registry
  vault balance for the warmup, core, v3 and v2 sponsors. Run before
  and after each case; output goes to `../evidence/evidence-<label>.json`.
  It reads `../accounts.json` for the account addresses.
- `concurrent.cjs <keyFile>` — 10 concurrent sponsored txs.
- `simulate-willpay.cjs` — off-chain willPay checks for each voucher
  case (control true, each bad case reverts with its error).

RPC notes: the Atlantic RPC used here is
`https://atlantic.dplabs-internal.com`. If a run fails to connect,
retry in this order: direct with proxy env stripped, then the
freesocks proxy (`https_proxy=http://127.0.0.1:7890`), then the
browser. Ethers `broadcastTransaction` rejects type `0x53`, so the
scripts send raw through `eth_sendRawTransaction`.
