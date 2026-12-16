# ParkSmart — presentation script

Slide text (what goes on the slide) and speaker notes (what to say). 14 slides + appendix.
Design rules: the ParkSmart deck design system (blue `#0b4fa3`, yellow `#ffc72c`, Poppins).
Every headline = statement in ink + *point in blue*.

Real numbers used below come from this repo on 2026-12-16: 108 spots, 3 campuses, 8 floors,
a fresh contract (reset 16 Dec) with every record verified 100%.

---

## 1. Title

- **ParkSmart**
- Local Simulation of IoT and Blockchain Integration
- ISYS6289003 Collaborative Computing · BINUS University
- Proposed by: Volleyball Legends — Artatama Hafthah · Tristan Ice Bradley · Edmund Maxwel · Randy Wayland

**Say:** "Good morning. We're Volleyball Legends, and this is ParkSmart: free parking spots you can see, and parking records you can prove."

## 2. Meet Tristan!

- Photo: Tristan in the BINUS Anggrek basement *(to be taken)*
- **Meet Tristan!**

**Say:** "This is Tristan. Class at 08:00. It's 07:52."

## 3. Tristan's 8-minute hunt

Headline: **07:52, class at 08:00 — *and every floor says "full".***

Journey (left to right, red pin at each pain):
- **07:52** B1 — full. *"Aduh, B1 penuh."*
- **07:55** B2 — full. *"B2 juga?!"*
- **07:59** B3 — one spot left at the far end.
- **08:04** walks into class late.

Thought bubble: *"Kalau aja ada app yang kasih tau slot mana yang kosong…"*

Two problems (bottom strip):
1. **No live view** — you only find out a floor is full by driving through it.
2. **No proof** — parking records sit in a normal database; anyone with access can edit them and nobody would know.

**Say:** "Tristan has two problems. He can't see free spots before he drives in. And even if someone kept records, he couldn't trust them — a normal database can be edited without a trace."

## 4. Problem → goal at a glance

Headline: **Two problems, one pipeline — *see it live, prove it later.***

| | |
|---|---|
| **Challenges** | No live view of free spots · records can be edited without a trace |
| **Question** | How might we show free spots in real time **and** make every parking record tamper-evident? |
| **Solution** | IoT sensors → MQTT → Node.js → SHA-256 → smart contract → dashboard |
| **Scope** | 3 BINUS campuses · 8 floors · 108 spots · runs fully local (Hardhat, chainId 31337) |

**Say:** "Our goal: a live dashboard of free spots, and a blockchain fingerprint for every record so any edit is detected."

## 5. System architecture

Headline: **Five steps — *from a sensor reading to a provable record.***

1. **Sense** — `sensor.js` simulates a distance sensor per spot
2. **Transport** — MQTT broker (`broker.js`, Aedes)
3. **Process** — `processor.js` validates, hashes with SHA-256
4. **Store** — hash on the `ParkingData` contract (Hardhat) · full record off-chain in `records.json`
5. **Show + verify** — `server.js` + web dashboard recompute and compare

Labels on each box = the mandatory components: Hardhat · Solidity · MQTT · SHA-256 · Node.js · Dashboard · Git.

**Say:** "Every required component is in this one picture. The yellow line is the only thing that goes on-chain: the hash."

## 6. Data path: sensor → MQTT → processor

Headline: **MQTT carries every reading — *the processor decides what reaches the chain.***

1. **Sensor publishes** — every 5 s, one JSON message per spot
   `{"slotId":"F-14","status":"free","distanceCm":228,…}`
2. **Topic** — `parksmart/ata2026/<lot>/<floor>/<spot>`, e.g. `…/bekasi/F/F-14`
3. **Processor** — validate → canonical JSON → SHA-256 → `storeData(slotId, hash)` via **ethers.js**

Callout: *Only status changes are stored — fewer transactions, same truth.*

**Say:** "The sensor doesn't talk to the blockchain. It publishes to MQTT; the processor subscribes, checks the reading, hashes it and sends one transaction through ethers.js."

## 7. Smart contract

Headline: **The contract stores fingerprints — *not the data.***

| Stored | Functions | Why only the hash |
|---|---|---|
| `slotId` · `dataHash` · `timestamp` (block time) | `storeData(slotId, hash)` · `getCount()` · `getRecord(i)` · event `DataStored` | **Cost** — a 64-char hash is cheap. **Privacy** — no raw data on-chain. **Proof** — the hash is enough to detect any change. |

Code (small):
```solidity
struct Record { string slotId; string dataHash; uint256 timestamp; }
function storeData(string memory slotId, string memory dataHash) public
```

**Say:** "`ParkingData.sol` keeps three things per reading. Once written, a record can't be changed or deleted — that's what makes it a trustworthy reference."

## 8. Hashing & verification

Headline: **Change one word — *the fingerprint changes completely.***

Left (real record from our chain):
`{"slotId":"bekasi/F-14","status":"free","distanceCm":228,…}`
→ `ca677ab9…c0dc6dc5` ✓ matches on-chain

Right (same record, one word edited):
`"status":"taken"`
→ `aed268ca…19ce3dc5` ✗ does not match

How it works (3 steps):
1. **Canonical JSON** — same fields, same order, every time
2. **SHA-256** — 64-character fingerprint
3. **Verify** — recompute from `records.json`, compare with the chain

**Say:** "If anyone edits a stored record — even one word — its hash no longer matches the one on the blockchain, and we know."

## 9. Testing: verified vs tampered

Headline: **We tampered with our own data — *the system caught it.***

| Test | Expected | Result |
|---|---|---|
| Sensor publishes 108 spots | All appear on dashboard | ✓ |
| Spot changes status | 1 transaction, receipt shown | ✓ |
| Unchanged records | `verifyRecords.js` → all verified | ✓ |
| `tamper.js` edits one record | Record flagged **TAMPERED** | ✓ |
| Write call through `/rpc` | Refused (read-only) | ✓ |

Right: before / after screenshots (integrity 100% → one record red).

Key takeaway band: *Detection works on every edited record; untouched records stay verified.*

**Say:** "We didn't just claim it — we attacked it."

## 10. Live demo

Headline: **Live demo.**

Presenter checklist (small): chain → deploy → broker → sensor → processor → server → open dashboard → run `tamper.js`.

**Script:** show free count changing → open one record + its blockchain receipt → run `tamper.js` → dashboard flags it.
Backup: screen recording on the laptop desktop.

## 11. GitHub & stages

Headline: **Built together — *branches, pull requests, weekly pushes.***

Branches: `main` ← `development` ← `feature/*`
Timeline *(draft: check each week against the real checkpoints with the team)*:
- **Week 2** — case study, architecture, repo set up
- **Week 5** — Hardhat + `ParkingData.sol` deployed locally
- **Week 8** — MQTT sensors + processor hashing to the chain
- **Week 11** — dashboard, verification, tamper test
- **Week 13** — final demo, docs, slides

Contributions: commits per member *(update from GitHub Insights before presenting)*.

**Say:** "Every feature went through a feature branch and a pull request into development."

## 12. Limitations & next

Headline: **What it proves — *and what it doesn't, yet.***

| Limitation | Next step |
|---|---|
| Proves a record wasn't edited — not that the sensor was right | Real sensors with calibration; magnetometer (Sensor B) as a second check |
| `storeData` has no access control | Only the processor's address may write |
| Local chain only | Testnet, then a permissioned chain for campuses |
| Simulated data | Pilot on one floor of BINUS Anggrek |

**Say:** "Blockchain makes the record honest; it can't make the sensor honest. That's our next step."

## 13. Tristan, 07:52 — with ParkSmart

Headline: **Parking you can trust — *block by block.***

Story: 07:52 → opens ParkSmart → *B3 · 4 free* → parks at 07:53 → on time.

Outcomes (right column):
- Live free spots per campus and floor
- Every reading fingerprinted with SHA-256
- Any edit detected on the dashboard
- 108 spots today — the same five steps scale to a city

**Say:** "Same Tristan, same 07:52. This time he's on time — and the record of that spot can be proven."

## 14. Thank you

**Thank you** · Questions? · repo link + QR · team photos.

Q&A owners: architecture & MQTT — ___ · smart contract — ___ · hashing & testing — ___ · dashboard & GitHub — ___

---

## Appendix

- A1. Detailed architecture diagram (`docs/images/architecture.png`)
- A2. Data structures: payload · hashed record · on-chain struct · `records.json` entry
- A3. Dashboard annotated screenshot
- References: Hardhat docs, Solidity docs, MQTT (OASIS MQTT v3.1.1/5.0), ethers.js v5 docs, NIST FIPS 180-4 (SHA-256)
