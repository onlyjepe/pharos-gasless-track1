# Boundary evidence — Pharos Gasless, Track 1

Chain: Pharos Atlantic Testnet, chain ID 688689.
Explorer: https://atlantic.pharosscan.xyz
All hashes below are on Atlantic. Balances are in wei unless noted.

## B1 — sponsored tx from an unactivated account

Status: **done, 2026-12-10 11:00 WIB.**

- Throwaway account `0x36B1159f79895258c5C678099FfE31725cB74448`,
  0 PHRS, never transacted before the attempt.
- Run: `node send-warmup.cjs ../wallets/b1-throwaway.key 1` through the
  permissionless warmup sponsor `0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356`.
- Outcome: the chain rejected the transaction before inclusion,
  errcode 80004 `INVALID_ACCOUNT_ADDRESS`. There is no transaction
  hash because nothing was included — the RPC rejection is the
  evidence the challenge asks for ("RPC error with transaction trace").
- Payer comparison (snapshots `evidence-before-b1.json` at block
  34293066 and `evidence-after-b1.json` at block 34293128):
  throwaway stayed at 0 PHRS, nonce 0, minted 0. Real A/B/C unchanged
  (4,937,684,999,958,685 wei each, nonce 3, minted 1/1/0).

## B2 — sponsored tx approved when the sender has no native PHRS

Status: **done, 2026-12-07.**

- Sim B `0x60969991068f70aF8dD16D02BAE28cD646E2cf75` held 0 PHRS and
  was approved through the warmup sponsor (control mint, tx
  `0xfb088dade1686cd8cbf4eae676a97899fbbf6ba4ed090ade3453706b1716ec94`,
  block 34084717, status 1, gasUsed 49,481, sender paid 0 gas).
  A second mint followed (tx
  `0x0517e617c312bf9f83d65204f209b388eb891725cd3cfec86bb0cbe1c9e1db87`,
  block 34084900, status 1). Sim B minted 13 in total across the
  pre-test and paid no gas.
- Real A/B arrived with 0.019979 PHRS, so the zero-balance case rests
  on the sim B run.

## B3 — application-level revert

Status: **done, 2026-12-09.**

- Real C (zero-quota account) called `FeeToken.mint` as a non-owner
  through the warmup sponsor, so the app call reverts on-chain.
- Tx `0x1156dab8f2a8166cc73343be0a3a4147b4cae1861d891c6ba5b1349e36368500`,
  block 34248341, receipt status 0, gasUsed 62,449, 1 log, minted 0.
- Sender PHRS before and after: 4,937,684,999,958,685 wei, unchanged.
  The sponsor paid the gas even for the reverted call.
- Comparison: the valid mints (below) are status 1, minted 1; this
  one is status 0, minted 0; in both cases the sender paid 0 gas.
- Note: `DemoTarget.mint` never reverts (it only adds to a mapping and
  emits), so `mint(0)` could not serve as the rejected case. The
  FeeToken mint revert is used instead. The challenge reference app's
  0-pass is a different contract whose address is not on the page.

Valid mints for comparison (warmup sponsor, sender paid 0 gas):

- Real B mint, tx
  `0xb3fb3c66761e2d0b83f9e2817a0990b0998f886ef05b84e5dcba4396a3ec0ba1`,
  block 34248008, status 1, gasUsed 83,316, minted 1.
- Real A mint, tx
  `0x6a1cea6eaf3fcac2fc4b8e36217dad4227f747de17b5a4a6a345698da49df407`,
  block 34248027, status 1, gasUsed 83,316, minted 1.

## B4 — payer balance before and after each check

Status: **done, snapshots collected 2026-12-09–10.**

- `evidence-baseline.json` (block 34249153), `evidence-before-b1.json`
  (block 34293066), `evidence-after-b1.json` (block 34293128).
- Each snapshot records PHRS, nonce, FEE balance, minted count and v3
  quota for real A/B/C, plus PHRS and registry vault balance for the
  warmup, core, v3 and v2 sponsors.
- Result: no sponsored transaction changed any sender's PHRS. Real
  A/B/C each went from 0.019979 PHRS on arrival to
  4,937,684,999,958,685 wei after locking 0.015 PHRS each into the v3
  vault; the drop is the lock plus lock gas, not sponsored gas.
- Sponsor vaults at the after-B1 snapshot: warmup
  999,982,099,189,000,000,000 wei locked; core
  999,999,963,950,000,000,000; v3 325,000,000,000,000,000 (0.325 PHRS);
  v2 50,000,000,000,000,000 (0.05 PHRS).

## B5 — sponsor vault with insufficient funds

Status: **done, 2026-12-09.**

- The v3 custom sponsor's vault sits below the SponsorRegistry water
  level, so the chain refuses any transaction naming v3 as payer with
  `TX_SPONSOR_BELOW_WATER_LEVEL`, errcode 164.
- Three control attempts (real B, valid voucher, v3 as payer) failed
  at three vault levels:
  - 0.20 PHRS, tx
    `0xc1256db69fdd9d38f8986672859940d81ef488549c6f3621f42c85b38557b8f3`
  - 0.25 PHRS (after 0.05 locked, lock tx
    `0x4e2b52293337d80601477b83aeef0845ce764c4824a63b693a36c894359bcad8`,
    block 34247904), tx
    `0xfda58a0673003557e49cd584d4d66011b82c817c20d815677ed7549f32263591`
  - 0.325 PHRS (after 0.03 + 0.015 each from A/B/C locked), tx
    `0xf7c5480d849ce604994f4674df5e9bc0df427ff89cb1223bf7522046590774f3`
- Failed attempts cost nothing: sender PHRS unchanged, quota untouched
  (0.1 FEE left), 0 spent, 0 minted.
- Honest note: the script printed "tx visible on chain: yes" for
  these hashes even though the sends failed, and explorer visibility
  of the rejected hashes was not verified. The rejection itself
  (errcode 164) is the evidence; the hashes are recorded as returned
  by the send.
- Topping up was stopped after the third level: three points plus the
  official sponsors holding ~1,000 PHRS each point to a water level
  far above what testnet funds can reach. The v3 vault's 0.325 PHRS is
  recoverable in principle via registry withdraw/claim (untested).

## B6 — willPay rejects a tx over the maximum fee (Track 1 only)

Status: **pending — waits on the challenge funding pool.**

- The policy is proven off-chain: `test_rejectsFeeAboveMaximum` in
  `test/TargetedSponsor.t.sol` passes, and `simulate-willpay.cjs`
  shows the high-fee voucher reverting while the control passes.
- The live run is ready: `node send.cjs <keyFile> highFee` (feeAmount
  0.02 FEE, above the 0.01 max, normal gas limit). Expected: rejection
  from the custom policy contract, no Sponsored event, quota untouched.
- It cannot run yet: every transaction naming v3 as payer is refused
  at the water level (see B5), so no live B6 hash exists. It runs as
  soon as the v3 vault clears the water level via the challenge
  funding pool.
- Do not use the `overGas` case for B6: that tests the gas cap, not
  the fee threshold.
