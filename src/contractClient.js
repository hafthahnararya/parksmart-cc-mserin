const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");

// Hardhat's public test mnemonic. Local development only, never use on a real network.
const DEFAULT_HARDHAT_MNEMONIC = "test test test test test test test test test test test junk";

function loadContractInfo() {
  return JSON.parse(fs.readFileSync(path.join(__dirname, "..", "config", "contractInfo.json"), "utf8"));
}

function loadAbi(abiJsonPath) {
  const artifact = JSON.parse(fs.readFileSync(path.join(__dirname, "..", abiJsonPath), "utf8"));
  return artifact.abi;
}

function getParkingContract() {
  const { address, abiPath, networkUrl } = loadContractInfo();
  const provider = new ethers.providers.JsonRpcProvider(networkUrl);
  const wallet = ethers.Wallet.fromMnemonic(DEFAULT_HARDHAT_MNEMONIC).connect(provider);
  const contract = new ethers.Contract(address, loadAbi(abiPath), wallet);
  return { contract, provider, wallet };
}

module.exports = { getParkingContract };
