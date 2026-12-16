require("@nomiclabs/hardhat-ethers");

module.exports = {
  solidity: "0.8.20",
  networks: {
    localhost: { url: `http://127.0.0.1:${process.env.HARDHAT_PORT || 8545}` }, // npm run demo can change the port
  },
};
