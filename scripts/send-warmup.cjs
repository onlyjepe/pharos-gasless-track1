// Send a type 0x53 sponsored tx naming the warmup sponsor as payer.
// The warmup sponsor is permissionless (willPay returns true for our
// DemoTarget.mint call with empty payerData) and its vault is funded,
// so this validates the tx format end-to-end.
const fs = require("fs");
const { ethers } = require("ethers");
const { senderDigest } = require("./sponsored.cjs");
const RPC_URL = "https://atlantic.dplabs-internal.com";
const CHAIN_ID = 688689;
const WARMUP = "0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356";
const TARGET = "0xd06dB5794b87CB44e68Ac9a17bcFBa096BaDF32d";
const provider = new ethers.JsonRpcProvider(RPC_URL);
async function main() {
  const keyFile = process.argv[2];
  const senderKey = fs.readFileSync(keyFile, "utf8").trim();
  const sender = new ethers.Wallet(senderKey).address;
  const nonce = await provider.getTransactionCount(sender);
  const mintArg = BigInt(process.argv[3] || "1");
  const mintData = "0xa0712d68" + ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [mintArg]).slice(2);
  const tx = {
    chainId: CHAIN_ID, nonce,
    maxPriorityFeePerGas: 0n,
    maxFeePerGas: 1000000000n,
    gasLimit: 150000n,
    to: TARGET, value: 0n, data: mintData, accessList: [],
    payer: WARMUP, payerData: "0x",
  };
  const sDigest = senderDigest(tx);
  const sig = new ethers.SigningKey(senderKey).sign(sDigest);
  const ri = (x) => { const n = BigInt(x); return n === 0n ? "0x" : ethers.toBeHex(n); };
  const raw = ethers.concat(["0x53", ethers.encodeRlp([ri(tx.chainId), ri(tx.nonce), ri(tx.maxPriorityFeePerGas), ri(tx.maxFeePerGas), ri(tx.gasLimit), tx.to, ri(tx.value), tx.data, tx.accessList, tx.payer, tx.payerData, ri(sig.yParity), sig.r, sig.s])]);
  console.log("sender:", sender, "nonce:", nonce, "mintArg:", mintArg.toString());
  console.log("txHash:", ethers.keccak256(raw));
  try {
    const sentHash = await provider.send("eth_sendRawTransaction", [raw]); const sent = { hash: sentHash, wait: async () => await provider.waitForTransaction(sentHash, 1) };
    console.log("sent, hash:", sent.hash);
    const receipt = await sent.wait(1);
    console.log("receipt status:", receipt.status, "gasUsed:", receipt.gasUsed.toString(), "block:", receipt.blockNumber);
    console.log("logs:", receipt.logs.length);
  } catch (e) {
    console.log("SEND FAILED:", e.message.slice(0, 400));
  }
  const target = new ethers.Contract(TARGET, ["function minted(address) view returns (uint256)"], provider);
  console.log("minted:", (await target.minted(sender)).toString());
  console.log("sender PHRS:", (await provider.getBalance(sender)).toString());
}
main().catch((e) => { console.error(e); process.exit(1); });
