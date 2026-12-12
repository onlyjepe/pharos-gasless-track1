// Sponsored transaction (type 0x53) builder for Pharos Atlantic.
// Spec: PharosNetwork/pharos-proposal, proposals/sponsored_transaction.md
// Payload (14 fields, EIP-2718): 0x53 || rlp([chain_id, nonce,
// max_priority_fee_per_gas, max_fee_per_gas, gas_limit, to, value, data,
// access_list, payer, payer_data, y_parity, r, s])
//
// Sender digest: keccak256(0x53 || rlp([chain_id, nonce, max_priority_fee,
// max_fee_per_gas, gas_limit, to, value, data, access_list, payer, payer_data]))
// EOA payer digest: keccak256(0x53 || 0x00 || rlp([chain_id, sender, nonce,
// max_priority_fee_per_gas, max_fee_per_gas, gas_limit]))
// EOA payer_data = 65 bytes: r || s || y_parity.

const { ethers } = require("ethers");

const TX_TYPE = 0x53;
const PAYER_MAGIC = 0x00;

// RLP integer: 0 encodes as empty ("0x" -> 0x80), anything else as minimal
// big-endian bytes. ethers.toBeHex(0) gives "0x00" (a one-byte zero), which
// is wrong for RLP, so zero is special-cased here.
function rlpInt(v) {
  const n = BigInt(v);
  return n === 0n ? "0x" : ethers.toBeHex(n);
}

// Build the 11-field unsigned list (everything except the sender signature).
// RLP wants BytesLike, so numbers go through rlpInt.
function unsignedFields(tx) {
  return [
    rlpInt(tx.chainId),
    rlpInt(tx.nonce),
    rlpInt(tx.maxPriorityFeePerGas),
    rlpInt(tx.maxFeePerGas),
    rlpInt(tx.gasLimit),
    tx.to,
    rlpInt(tx.value),
    tx.data,
    tx.accessList,
    tx.payer,
    tx.payerData,
  ];
}

function senderDigest(tx) {
  const encoded = ethers.encodeRlp(unsignedFields(tx));
  const preimage = ethers.concat(["0x53", encoded]);
  return ethers.keccak256(preimage);
}

function payerDigest(tx, sender) {
  const encoded = ethers.encodeRlp([
    rlpInt(tx.chainId),
    sender,
    rlpInt(tx.nonce),
    rlpInt(tx.maxPriorityFeePerGas),
    rlpInt(tx.maxFeePerGas),
    rlpInt(tx.gasLimit),
  ]);
  const preimage = ethers.concat(["0x53", "0x00", encoded]);
  return ethers.keccak256(preimage);
}

// Sign a 32-byte digest with a private key, returning { yParity, r, s }
// in the low-s form ethers produces.
function signDigest(pk, digest) {
  const signingKey = new ethers.SigningKey(pk);
  const sig = signingKey.sign(digest);
  return { yParity: sig.yParity, r: sig.r, s: sig.s };
}

// Sign a sponsored tx. senderPk signs the sender digest, payerPk (EOA payer)
// signs the payer digest. Returns the raw signed transaction hex.
function signSponsored(tx, senderPk, payerPk) {
  const senderAddr = new ethers.Wallet(senderPk).address;
  const sDigest = senderDigest(tx);
  const pDigest = payerDigest(tx, senderAddr);
  const payerSig = signDigest(payerPk, pDigest);
  // payer_data = r || s || y_parity (65 bytes)
  const payerData = ethers.concat([
    ethers.zeroPadValue(payerSig.r, 32),
    ethers.zeroPadValue(payerSig.s, 32),
    ethers.toBeHex(payerSig.yParity, 1),
  ]);
  const txWithPayerData = { ...tx, payerData };
  const sDigest2 = senderDigest(txWithPayerData);
  const senderSig = signDigest(senderPk, sDigest2);
  const signed = ethers.concat([
    "0x53",
    ethers.encodeRlp([
      ...unsignedFields(txWithPayerData),
      rlpInt(senderSig.yParity),
      senderSig.r,
      senderSig.s,
    ]),
  ]);
  return {
    raw: signed,
    hash: ethers.keccak256(signed),
    senderDigest: sDigest2,
    payerDigest: pDigest,
    payerData,
  };
}

module.exports = { senderDigest, payerDigest, signDigest, signSponsored, TX_TYPE };

// Self-test against the spec's test vector when run directly.
if (require.main === module) {
  const tx = {
    chainId: 1337,
    nonce: 0,
    maxPriorityFeePerGas: 1,
    maxFeePerGas: 10,
    gasLimit: 50000,
    to: "0x",
    value: 0,
    data: "0x6000",
    accessList: [],
    payer: "0x1563915e194d8cfba1943570603f7606a3115508",
    payerData:
      "0x8db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f00",
  };
  const sender = "0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a";
  const expectPayerDigest =
    "0xa869aff4d1e5e7842591555af8f4d4ae957f4f16ce67846dae43ce4917401143";
  const expectSenderDigest =
    "0xbcdd6a47eb61aebd0bf0c10495715e0b79117e7574f9c29232a13c1dd469e761";
  const expectRaw =
    "0x53f8aa82053980010a82c3508080826000c0941563915e194d8cfba1943570603f7606a3115508b8418db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f0001a095792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0a04ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb";
  const expectHash =
    "0xc66e09ea428485b2dbf61a7c74b39acaf302aa8670b3dd7d4f212c06709607fe";

  const pd = payerDigest(tx, sender);
  const sd = senderDigest(tx);
  console.log("payer digest match:", pd === expectPayerDigest, pd);
  console.log("sender digest match:", sd === expectSenderDigest, sd);

  // Rebuild the signed tx from the known sender signature.
  const yParity = 1;
  const r =
    "0x95792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0";
  const s =
    "0x4ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb";
  const raw = ethers.concat([
    "0x53",
    ethers.encodeRlp([...unsignedFields(tx), rlpInt(yParity), r, s]),
  ]);
  console.log("raw tx match:", raw === expectRaw);
  console.log("tx hash match:", ethers.keccak256(raw) === expectHash);
  // Recover sender from the signature to confirm.
  const recovered = ethers.recoverAddress(sd, { yParity, r, s });
  console.log("sender recovery match:", recovered.toLowerCase() === sender.toLowerCase(), recovered);
}
