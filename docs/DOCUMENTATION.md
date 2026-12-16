# ParkSmart — Technical Documentation

**Course:** Collaborative Computing (ISYS6289003) · **Project module:** Local Simulation of IoT and Blockchain Integration
**Team ParkSmart:** Artatama Hafthah, Tristan Ice, Randy Wayland, Edmund Maxwell

ParkSmart is a local, end-to-end simulation of tamper-evident parking records for three BINUS campuses.
Simulated sensors report whether each parking spot is free or taken over MQTT. A Node.js backend hashes every
status change with SHA-256 and stores the hash in a Solidity smart contract on a local Hardhat chain, while the full
record stays off-chain. A web dashboard shows the live parking state, the on-chain records and their transactions,
and re-checks every saved record against its on-chain hash.

Contents: [1. Case study](#1-case-study) · [2. System architecture](#2-system-architecture) ·
[3. Data structures](#3-data-structures) · [4. Implementation stages](#4-implementation-stages) ·
[5. Testing and validation](#5-testing-and-validation) · [6. Limitations](#6-limitations)

---

## 1. Case study

**Problem.** Parking operators report how many spots were used and how much they earned, but the people who rely on
those numbers (the lot owner, the operator and the local government) cannot check them independently. Records kept in
one operator-controlled database can be edited after the fact without anyone noticing.

**Goal.** Make every parking event *tamper-evident*: once a spot's status change is recorded, any later edit to that
record can be detected by anyone with access to the chain.

**Scope of the simulation.**

| Location | Type | Floors / sections | Spots |
|---|---|---|---|
| BINUS Anggrek (`anggrek`) | Basement building | Basement 1, 2, 3 | 44 |
| BINUS Bekasi (`bekasi`) | Open-air lot | Front lot, Rear lot | 26 |
| BINUS Alam Sutera (`alam-sutera`) | Multi-storey | Level P1, P2, Rooftop | 38 |
| **Total** | | **8** | **108** |

Layouts and spot counts are simulated (defined in `src/lotLayout.js`), not the campuses' real parking.

**What the system proves, and what it does not.** Verification proves a stored record was not changed after it was
saved. It does not prove the sensor read the spot correctly in the first place.

---

## 2. System architecture

![ParkSmart system architecture](images/architecture.png)

Source: [`images/architecture.svg`](images/architecture.svg) (the PNG is the same diagram at 2x, for slides).
The same flow as a Mermaid chart, which GitHub renders from text:

```mermaid
flowchart LR
  subgraph IoT["IoT layer (simulated)"]
    S["sensor.js<br/>108 simulated distance sensors<br/>3 campuses, 8 floors"]
  end

  B(("MQTT broker<br/>HiveMQ (public)<br/>or broker.js (local)"))

  subgraph Backend["Node.js backend"]
    P["processor.js<br/>validate → SHA-256 → storeData()"]
    W["server.js<br/>MQTT subscriber + REST API<br/>+ read-only RPC proxy"]
    T["subscriber.js<br/>terminal view"]
  end

  subgraph Chain["Hardhat local blockchain (chainId 31337)"]
    C["ParkingData.sol<br/>slotId + SHA-256 hash + block time"]
  end

  F[("data/records.json<br/>off-chain full records<br/>+ txHash + block")]
  D["Web dashboard<br/>public/index.html + app.js"]

  S -- "publish<br/>parksmart/ata2026/lot/floor/spot" --> B
  B -- "subscribe parksmart/ata2026/#" --> P
  B -- "subscribe" --> W
  B -- "subscribe" --> T
  P -- "storeData(slotId, hash)<br/>ethers.js transaction" --> C
  P -- "append record" --> F
  W -- "/verify: recompute hash<br/>and compare with getRecord()" --> C
  W -- "read" --> F
  D -- "HTTP: /latest-sensor, /verify<br/>/rpc (eth_call only)" --> W
```

**Components**

| Component | File(s) | Role |
|---|---|---|
| Sensor simulator | `sensor.js`, `src/lotLayout.js` | Simulates one ceiling-mounted distance sensor per spot. Publishes a reading when a spot changes, a full refresh every 30 s, and a summary per campus. Messages are *retained*, so a new subscriber immediately gets the current state. |
| MQTT broker | public `broker.hivemq.com`, or `broker.js` (Aedes) | Routes messages between publisher and subscribers. `npm run broker` runs a local broker for offline demos. |
| Shared MQTT config | `src/mqttConfig.js` | One place for broker URL, topic layout and message validation, used by every process. |
| Relay / processor | `processor.js`, `src/hash.js`, `src/store.js`, `src/contractClient.js` | Subscribes to all readings, keeps only status changes, hashes the record with SHA-256, sends `storeData()` to the contract (transactions are queued one at a time to avoid nonce conflicts), and saves the full record plus `txHash` and block number off-chain. |
| Smart contract | `contracts/ParkingData.sol`, `scripts/deploy.js` | Append-only list of `(slotId, dataHash, timestamp)`. Deployment writes the address to `config/contractInfo.json`. |
| Dashboard server | `server.js` | Express server. Subscribes to MQTT and caches the latest state, serves the UI, exposes `/latest-sensor`, `/sensor-history`, `/verify`, `/contract-ui.json`, and a read-only `/rpc` proxy to Hardhat (write methods such as `eth_sendTransaction` are refused). Bound to `127.0.0.1` only. |
| Web dashboard | `public/index.html`, `public/app.js` | Plain JS, no external CDN. Shows the parking state per campus and floor, the activity feed, the on-chain records with their transaction receipts, and the integrity check. Written for non-technical readers. |
| Terminal subscriber | `subscriber.js` | The same MQTT data as the dashboard, per floor; `node subscriber.js anggrek` lists every spot. |
| Verification tools | `tools/verifyRecords.js`, `tools/tamper.js`, `tools/verifyCountAndLast.js` | Command-line integrity check and tampering demo. |

**One status change, step by step**

```mermaid
sequenceDiagram
  participant S as sensor.js
  participant M as MQTT broker
  participant P as processor.js
  participant C as ParkingData (Hardhat)
  participant F as records.json
  participant W as server.js
  participant D as Dashboard

  S->>M: publish anggrek/B1/B1-07 {occupied: true, distanceCm: 32, ...}
  M->>P: deliver reading
  M->>W: deliver reading (live view)
  P->>P: status changed? canonical JSON → SHA-256
  P->>C: storeData("anggrek/B1-07", hash)
  C-->>P: receipt (txHash, block)
  P->>F: append {index, record, hash, txHash, block}
  D->>W: GET /verify (every few seconds)
  W->>F: read stored record
  W->>C: getRecord(index)
  W-->>D: match → "Untouched" / mismatch → "Changed!"
```

---

## 3. Data structures

### 3.1 MQTT topics and messages

Base topic: `parksmart/ata2026` (override with `BASE_TOPIC`). Subscribers use `parksmart/ata2026/#`.

**Spot reading** — topic `parksmart/ata2026/<lotId>/<zoneId>/<slotId>`, retained

```json
{
  "lotId": "anggrek",
  "zoneId": "B1",
  "slotId": "B1-07",
  "occupied": true,
  "distanceCm": 32,
  "batteryPct": 87.4,
  "timestamp": "2026-12-10T08:35:11.402Z"
}
```

| Field | Type | Meaning |
|---|---|---|
| `lotId` | string | Campus id: `anggrek`, `bekasi`, `alam-sutera` |
| `zoneId` | string | Floor or section, e.g. `B1`, `F`, `RT` |
| `slotId` | string | Spot id, unique within the campus, `<zoneId>-<nn>` |
| `occupied` | boolean | `true` when a car is in the spot |
| `distanceCm` | number | Distance from the ceiling sensor to the nearest object: 10–60 cm with a car, 150–300 cm empty |
| `batteryPct` | number | Simulated sensor battery |
| `timestamp` | ISO-8601 string | When the sensor took the reading |

**Campus summary** — topic `parksmart/ata2026/<lotId>/summary`, retained

```json
{
  "lotId": "anggrek", "totalSlots": 44, "occupiedCount": 29, "availableCount": 15,
  "zones": [{ "zoneId": "B1", "totalSlots": 16, "occupiedCount": 14, "availableCount": 2 }],
  "timestamp": "2026-12-10T08:35:11.402Z"
}
```

**Validation** (`src/mqttConfig.js`). The public broker lets anyone publish, so every consumer accepts a message only
if the topic has the expected shape, every id matches `^[A-Za-z0-9_-]{1,20}$`, the payload's `slotId` matches the
topic, and `occupied` is a boolean. Invalid messages are dropped.

### 3.2 Hashed record (what the fingerprint covers)

The processor builds this record for each status change and hashes it. `src/hash.js` serialises it with a fixed
field order, so the same record always gives the same hash:

```js
canonical(r) = JSON.stringify({ slotId, status, distanceCm, timestamp })
hash         = SHA-256(canonical(r))   // 64 hex characters
```

```json
{ "slotId": "anggrek/B1-07", "status": "taken", "distanceCm": 32, "timestamp": "2026-12-10T08:35:11.402Z" }
```

`slotId` here is the global spot key `<lotId>/<slotId>`, so spots in different campuses never collide.
`status` is `"taken"` or `"free"`.

### 3.3 On-chain structure (`contracts/ParkingData.sol`)

```solidity
struct Record {
    string  slotId;     // "anggrek/B1-07"
    string  dataHash;   // SHA-256 hex of the canonical record
    uint256 timestamp;  // block.timestamp when stored
}
Record[] private records;
event DataStored(uint256 indexed index, string slotId, string dataHash, uint256 timestamp);
```

| Function | Type | Purpose |
|---|---|---|
| `storeData(string slotId, string dataHash)` | transaction | Appends a record and emits `DataStored` |
| `getCount()` | view | Number of stored records |
| `getRecord(uint256 index)` | view | `(slotId, dataHash, timestamp)` at an index |

Only the hash goes on-chain: it is small and fixed-size, and it reveals nothing about the record by itself.

### 3.4 Off-chain store (`data/records.json`)

One entry per on-chain record, written by the processor after the transaction is mined:

```json
{
  "index": 12,
  "record": { "slotId": "anggrek/B1-07", "status": "taken", "distanceCm": 32, "timestamp": "2026-12-10T08:35:11.402Z" },
  "hash": "9f2c…e41a",
  "txHash": "0x5b1d…c09e",
  "block": 14
}
```

`index` links the entry to `getRecord(index)` on-chain. `txHash` and `block` are shown in the dashboard as the
record's "blockchain receipt".

### 3.5 Dashboard API (`server.js`)

| Endpoint | Returns |
|---|---|
| `GET /latest-sensor` | Layout (campus and floor names), latest reading per spot, campus summaries, MQTT status |
| `GET /sensor-history` | The last 150 readings |
| `GET /verify` | For the newest 100 stored records: `{ index, ok, txHash, block }`, plus totals |
| `GET /contract-ui.json` | Contract address and ABI |
| `POST /rpc` | Read-only JSON-RPC proxy to Hardhat (`eth_call`, `eth_blockNumber`, `eth_getCode`, …) |

---

## 4. Implementation stages

| Stage | What we did | Where |
|---|---|---|
| **1. System planning** | Chose smart parking as the case study (verifiable parking records for owner, operator and local government). Designed the data flow sensor → MQTT → backend → hash → contract → dashboard, and the message, record and contract structures above. | This document, `src/lotLayout.js` |
| **2. Environment setup** | Node.js 22+, Hardhat 2 with `@nomiclabs/hardhat-ethers`, local chain via `npx hardhat node` (chainId 31337, RPC `http://127.0.0.1:8545`). MQTT: public HiveMQ broker, plus a local Aedes broker (`npm run broker`) for offline use. | `package.json`, `hardhat.config.js`, `broker.js` |
| **3. Smart contract** | `ParkingData.sol` stores `(slotId, dataHash, timestamp)` in an append-only array with an event per record. `scripts/deploy.js` deploys it and writes the address to `config/contractInfo.json`. An earlier `EnergyData` contract from the class exercise was replaced by this case-specific contract. | `contracts/ParkingData.sol`, `scripts/deploy.js` |
| **4. Backend** | `processor.js` subscribes to `parksmart/ata2026/#`, validates each message, keeps status changes, builds the canonical record, hashes it with SHA-256 (Node `crypto`), and calls `storeData()` through ethers.js v5. Transactions are queued to avoid nonce conflicts. The full record, `txHash` and block go to `data/records.json`. | `processor.js`, `src/*.js` |
| **5. Web dashboard** | `server.js` subscribes to the same topic and serves the UI. The dashboard reads the contract through the read-only proxy (records and their count), shows each record's fingerprint and transaction receipt (block + tx hash), verifies every stored hash via `/verify`, and shows the live parking state per campus and floor. | `server.js`, `public/` |
| **6. Testing and validation** | `tools/tamper.js` edits a saved off-chain record; `tools/verifyRecords.js` and the dashboard detect it because the recomputed hash no longer matches the on-chain hash. See section 5. | `tools/` |

---

## 5. Testing and validation

### 5.1 Run the full system

```
npm i
npm run compile
npm run node          # terminal 1: Hardhat chain
npm run deploy        # terminal 2: deploy ParkingData
npm run sensor        # terminal 3: 108 simulated sensors
npm run processor     # terminal 4: hash + store on-chain
npm run dashboard     # terminal 5: http://localhost:3000
```

Offline variant: run `npm run broker` first and set `BROKER_URL=mqtt://localhost:1883` in every terminal
(PowerShell: `$env:BROKER_URL="mqtt://localhost:1883"`).

### 5.2 Test cases

| # | Test | Steps | Expected result |
|---|---|---|---|
| T1 | Sensor data reaches every subscriber | Run `sensor`, `subscriber` and `dashboard` | Terminal and dashboard show the same free / taken counts per campus and floor |
| T2 | A status change is stored on-chain | Wait for a car to arrive or leave | Processor logs `stored #N ... tx=... block=...`; `node tools/verifyCountAndLast.js` shows the new count and record |
| T3 | Stored records verify | `npm run verify` | `Verified N/N records (100.0%)`; dashboard shows 100% untouched |
| T4 | Tampering is detected | `npm run tamper`, then `npm run verify` | `TAMPER ALERT #i ...` in the terminal; dashboard shows "Changed!" on that record, a warning in "What just happened", the spot turns amber and the untouched share drops below 100% |
| T5 | Chain reset is handled | Restart `npm run node` without redeploying | Dashboard says the log needs to be set up again; after `npm run deploy` it recovers on its own |
| T6 | Invalid MQTT messages are ignored | Publish a message with a bad topic or missing `occupied` | No crash; the message does not appear anywhere |

---

## 6. Limitations

- **Simulation only.** Sensors, campuses and layouts are simulated. Real hardware (for example an ultrasonic sensor on
  an ESP32) would publish the same message format.
- **Integrity, not accuracy.** The chain proves records were not edited after saving, not that the sensor was right.
- **Local chain.** Hardhat runs locally with a well-known test account; restarting it erases the chain. Public testnets,
  MetaMask and gas costs are out of scope, as the project guide specifies.
- **Public broker.** The default HiveMQ broker is shared with everyone; messages are validated, but anyone can publish
  to the topic. Use a unique `BASE_TOPIC` or the local broker for demos.
- **Off-chain store.** `data/records.json` is a plain file; a production system would use a database.
