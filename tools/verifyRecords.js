// Dashboard verifier in the terminal: recompute each stored record's hash and compare with the chain.
const { getParkingContract } = require("../src/contractClient");
const { canonical, sha256 } = require("../src/hash");
const store = require("../src/store");

async function main() {
  const { contract, provider } = getParkingContract();
  const code = await provider.getCode(contract.address);
  if (code === "0x") throw new Error("No contract at " + contract.address + " (redeploy after restarting the node)");

  const rows = store.load();
  let ok = 0;
  for (const row of rows) {
    const onChain = (await contract.getRecord(row.index))[1];
    const good = sha256(canonical(row.record)) === onChain;
    if (good) ok++;
    else console.log(`TAMPER ALERT  #${row.index} ${row.record.slotId}  stored record no longer matches its on-chain hash`);
  }
  const pct = rows.length ? ((ok / rows.length) * 100).toFixed(1) : "0.0";
  console.log(`Verified ${ok}/${rows.length} records (${pct}%)`);
}

main().catch((e) => { console.error("Error:", e.message || e); process.exit(1); });
