// Send 10 sponsored txs concurrently (different nonces, same sender B),
// all via the warmup sponsor, to prove concurrent sponsored txs work.
const fs = require("fs");
const { ethers } = require("ethers");
const { senderDigest } = require("./sponsored.cjs");
const RPC_URL = "https://atlantic.dplabs-internal.com";
const CHAIN_ID = 688689;
const WARMUP = "0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356";
const TARGET = "0xd06dB5794b87CB44e68Ac9a17bcFBa096BaDF32d";
const provider = new ethers.JsonRpcProvider(RPC_URL);
async function main() {
  const senderKey = fs.readFileSync(process.argv[2], "utf8").trim();
  const sender = new ethers.Wallet(senderKey).address;
  const baseNonce = await provider.getTransactionCount(sender);
  const N = 10;
  const ri = (x) => { const n = BigInt(x); return n === 0n ? "0x" : ethers.toBeHex(n); };
  const jobs = [];
  for (let i = 0; i < N; i++) {
    const mintData = "0xa0712d68" + ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [1]).slice(2);
    const tx = { chainId: CHAIN_ID, nonce: baseNonce + i, maxPriorityFeePerGas: 0n, maxFeePerGas: 1000000000n, gasLimit: 150000n, to: TARGET, value: 0n, data: mintData, accessList: [], payer: WARMUP, payerData: "0x" };
    const sig = new ethers.SigningKey(senderKey).sign(senderDigest(tx));
    const raw = ethers.concat(["0x53", ethers.encodeRlp([ri(tx.chainId), ri(tx.nonce), ri(tx.maxPriorityFeePerGas), ri(tx.maxFeePerGas), ri(tx.gasLimit), tx.to, ri(tx.value), tx.data, tx.accessList, tx.payer, tx.payerData, ri(sig.yParity), sig.r, sig.s])]);
    jobs.push(provider.send("eth_sendRawTransaction", [raw]).then(h => ({ i, hash: h, ok: true })).catch(e => ({ i, ok: false, err: e.message.slice(0, 120) })));
  }
  const results = await Promise.all(jobs);
  for (const r of results) console.log("tx", r.i, r.ok ? "sent " + r.hash : "FAILED " + r.err);
  // Wait for receipts
  const hashes = results.filter(r => r.ok).map(r => r.hash);
  let ok = 0;
  for (const h of hashes) {
    const rc = await provider.waitForTransaction(h, 1, 60000).catch(() => null);
    if (rc && rc.status === 1) ok++;
    console.log(h.slice(0, 18), rc ? "status " + rc.status + " gas " + rc.gasUsed : "no receipt");
  }
  console.log("succeeded:", ok, "/", hashes.length);
  const target = new ethers.Contract(TARGET, ["function minted(address) view returns (uint256)"], provider);
  console.log("minted:", (await target.minted(sender)).toString());
  console.log("sender PHRS:", (await provider.getBalance(sender)).toString());
}
main().catch((e) => { console.error(e); process.exit(1); });
