// Send a type 0x53 sponsored tx on Pharos Atlantic, naming a contract
// sponsor (our TargetedSponsor) as the payer.
//
// The payer is a contract, so payerData is NOT an ECDSA signature. It is
// the ABI-encoded challenge voucher (origin, feeCurrency, feeAmount,
// gasLimit, expiry, nonce, salt, metadata), which the sponsor's willPay
// decodes and checks. Only the sender signs (the sender digest covers
// payer and payerData, so the sender commits to the sponsor and voucher).
//
// Usage:
//   node send.cjs <senderKeyFile> <case> [overrides...]
// Cases: control, badCurrency, lowFee, highFee, expired, overGas, revert0
// The script prints the raw tx, sends it, waits for the receipt, and
// prints the receipt + the sponsor quota + the target minted count.

const fs = require("fs");
const { ethers } = require("ethers");
const { signSponsored, senderDigest } = require("./sponsored.cjs");

const RPC_URL = "https://atlantic.dplabs-internal.com";
const CHAIN_ID = 688689;

const SPONSOR = "0xe0b197c761645145E46da9cdEc6b257977C8b53C";
const FEE = "0x40bB2Df078b35C29C2D9bda66A81142724114469";
const TARGET = "0xd06dB5794b87CB44e68Ac9a17bcFBa096BaDF32d";
const MINT_SEL = "0xa0712d68";

const provider = new ethers.JsonRpcProvider(RPC_URL);

function voucherABI(v) {
  const coder = ethers.AbiCoder.defaultAbiCoder();
  return coder.encode(
    ["tuple(address,address,uint256,uint256,uint64,uint256,bytes32,bytes)"],
    [[v.origin, v.feeCurrency, v.feeAmount, v.gasLimit, v.expiry, v.nonce, v.salt, v.metadata]]
  );
}

async function main() {
  const keyFile = process.argv[2];
  const caseName = process.argv[3] || "control";
  const senderKey = fs.readFileSync(keyFile, "utf8").trim();
  const sender = new ethers.Wallet(senderKey).address;
  const nonce = await provider.getTransactionCount(sender);
  const now = Math.floor(Date.now() / 1000);

  // Base voucher. Each case tweaks one field to break exactly one rule.
  const v = {
    origin: sender,
    feeCurrency: FEE,
    feeAmount: ethers.parseEther("0.002"),
    gasLimit: 150000n,
    expiry: now + 3600,
    nonce: 1n,
    salt: ethers.keccak256(ethers.toUtf8Bytes("pretest-" + caseName + "-" + Date.now())),
    metadata: "0x",
  };
  let gasLimit = 150000n;
  let mintArg = 1n;
  if (caseName === "badCurrency") v.feeCurrency = "0x0000000000000000000000000000000000000001";
  if (caseName === "lowFee") v.feeAmount = ethers.parseEther("0.0005");
  if (caseName === "highFee") v.feeAmount = ethers.parseEther("0.02"); // above the 0.01 max: B6 fee-threshold rejection
  if (caseName === "expired") v.expiry = now - 60;
  if (caseName === "overGas") { v.gasLimit = 400000n; gasLimit = 400000n; }
  if (caseName === "revert0") mintArg = 0n; // NOTE: DemoTarget.mint(0) does NOT revert (proven Dec 9); this case mints 0 and succeeds. The real app-revert evidence is send-warmup-reject.cjs (FeeToken.mint as non-owner).

  const payerData = voucherABI(v);
  const mintData = MINT_SEL + ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [mintArg]).slice(2);

  const tx = {
    chainId: CHAIN_ID,
    nonce,
    maxPriorityFeePerGas: BigInt(process.env.MAX_PRIORITY_FEE || "0"),
    maxFeePerGas: BigInt(process.env.MAX_FEE || "1000000000"), // 1 gwei default
    gasLimit,
    to: TARGET,
    value: 0n,
    data: mintData,
    accessList: [],
    payer: SPONSOR,
    payerData,
  };

  // Only the sender signs. The sponsor is a contract, so there is no
  // payer ECDSA signature; payerData is the voucher.
  const sDigest = senderDigest(tx);
  const signingKey = new ethers.SigningKey(senderKey);
  const sig = signingKey.sign(sDigest);
  // RLP integers: 0 is empty, anything else minimal big-endian.
  const ri = (x) => { const n = BigInt(x); return n === 0n ? "0x" : ethers.toBeHex(n); };
  const raw = ethers.concat([
    "0x53",
    ethers.encodeRlp([
      ri(tx.chainId),
      ri(tx.nonce),
      ri(tx.maxPriorityFeePerGas),
      ri(tx.maxFeePerGas),
      ri(tx.gasLimit),
      tx.to,
      ri(tx.value),
      tx.data,
      tx.accessList,
      tx.payer,
      tx.payerData,
      ri(sig.yParity),
      sig.r,
      sig.s,
    ]),
  ]);

  console.log("case:", caseName);
  console.log("sender:", sender, "nonce:", nonce);
  console.log("voucher:", JSON.stringify({ ...v, feeAmount: v.feeAmount.toString(), gasLimit: v.gasLimit.toString(), nonce: v.nonce.toString() }));
  console.log("raw:", raw);
  console.log("txHash:", ethers.keccak256(raw));

  let receipt = null;
  try {
    const sent = await provider.broadcastTransaction(raw);
    console.log("sent, hash:", sent.hash);
    receipt = await sent.wait(1);
    console.log("receipt status:", receipt.status, "gasUsed:", receipt.gasUsed.toString(), "block:", receipt.blockNumber);
  } catch (e) {
    console.log("SEND FAILED:", e.message.slice(0, 500));
    // If it was rejected at admission, it never lands. Check whether the
    // tx hash is visible at all (it should not be, for an invalid tx).
    try {
      const found = await provider.getTransaction(ethers.keccak256(raw));
      console.log("tx visible on chain:", found ? "yes" : "no");
    } catch (_) {
      console.log("tx visible on chain: no (lookup failed)");
    }
  }

  // Post-state, whatever happened.
  const sponsor = new ethers.Contract(
    SPONSOR,
    ["function quotaOf(address) view returns (uint256)", "function spentOf(address) view returns (uint256)", "function used(bytes32) view returns (bool)"],
    provider
  );
  const target = new ethers.Contract(
    TARGET,
    ["function minted(address) view returns (uint256)"],
    provider
  );
  console.log("quota left:", (await sponsor.quotaOf(sender)).toString());
  console.log("spent:", (await sponsor.spentOf(sender)).toString());
  console.log("minted:", (await target.minted(sender)).toString());
  console.log("sender PHRS:", (await provider.getBalance(sender)).toString());
  if (receipt) console.log("logs:", receipt.logs.length);
}

main().catch((e) => { console.error(e); process.exit(1); });
