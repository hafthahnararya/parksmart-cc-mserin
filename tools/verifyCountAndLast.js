const { getParkingContract } = require("../src/contractClient");

async function main() {
  const { contract, provider } = getParkingContract();
  const net = await provider.getNetwork();
  console.log("chainId:", net.chainId, "| contract:", contract.address, "| block:", await provider.getBlockNumber());
  const count = (await contract.getCount()).toNumber();
  console.log("getCount():", count);
  if (!count) return console.log("No records yet.");
  const rec = await contract.getRecord(count - 1);
  console.log(`getRecord(${count - 1}):`, [rec[0], rec[1], rec[2].toString()]);
}

main().catch((e) => { console.error("Error:", e.message || e); process.exit(1); });
