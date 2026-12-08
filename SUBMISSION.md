# SemakBelian: hackathon submission

**Live app:** https://semakbelian-submission.onrender.com/ (no sign-in; synthetic sample data, reset daily at 03:00 Malaysia time)

**Repository:** https://github.com/derrick0214/SemakBelian (development); submitted code: https://github.com/derrick0214/SemakBelian-Submission

**Demo video:** https://derrick0214.github.io/SemakBelian-Submission/

*Updated on 8 December 2026, after the submission deadline, to describe the current app. The version submitted for judging is commit [`9e3efe6`](https://github.com/derrick0214/SemakBelian-Submission/tree/9e3efe6) of the submission repository.*

## Project description

**SemakBelian** ("check the purchase" in Malay) helps Malaysian food and beverage businesses stop paying for what they did not order or receive.

Restaurants pay supplier invoices every day, usually without matching them line by line against the purchase order (PO) and the signed delivery order (DO). SemakBelian does that three-way match for them, with three AI agents and the finance team in control:

- **Document Agent** reads the PO, DO and invoice from PDFs, scans or phone photos. Scans and photos are read by the **ILMU vision model (`ilmu-vision-v1.3`)**. When a supplier names a product differently ("Minyak Masak 5L" for "Cooking Oil 5L"), **ILMU (`ilmu-mini-v3.3`)** suggests the matching PO line for finance to confirm. A check can also include a second and third DO for a delivery over several trips, a return note and a supplier credit note.
- **Audit Agent** compares every line with fixed, auditable rules (decimal money, never AI arithmetic), investigates each difference, and links every figure back to the page of the original document it came from. Delivered quantities add up across DOs, returned goods are subtracted, and a credit note offsets the overcharge on its products. ILMU drafts the explanation and a message to the supplier in English, Bahasa Malaysia or Chinese; any figure the rules did not calculate is rejected.
- **Intelligence Agent** builds a price history from approved invoices only, compares the same product's price across branches, and uses ILMU to write purchasing and negotiation advice from those facts. Estimated savings are shown apart from money the checks actually recovered.

Finance decides: an invoice cannot be approved until every difference is explained or settled by a credit note, a supplier invoice can be approved only once, a likely duplicate invoice is flagged when it is opened, and every agent step is logged. Each person signs in with their own account and role (admin, finance or branch manager), and decisions are recorded under their name. Each request to ILMU is sent with `X-ILMU-No-Capture`, and ILMU processes data in Malaysia.

**Example (in the demo):** an invoice charges 20 cartons of cooking oil at RM45.00; the PO agreed RM40.00 and the signed DO shows 18 cartons. SemakBelian shows RM180.00 to query: RM90.00 for 2 cartons not delivered and RM90.00 for the price above the PO.

**Built with:** React, TypeScript, Node.js, PostgreSQL (Neon, Singapore region), ILMU API (chat, vision, text to speech for the demo narration). Deployed on Render.

## User testing

So far SemakBelian has only been tested by our team, with synthetic sample documents. Our next step is to have a food and beverage operator outside the team use it with anonymised supplier documents, and to record how long their manual check takes today, the differences SemakBelian finds, and their feedback.

## What works today

- Upload, extraction (PDF text, OCR and ILMU vision), three-way match, audit, hold and approval, CSV export, price history, agent activity log.
- Deliveries over several trips, return notes and credit notes.
- Personal accounts with three roles: admin, finance and branch manager. Branch managers see and upload only for their own branches and cannot approve.
- Duplicate-invoice warnings, and price comparison across branches.
- Workspaces for different businesses are isolated from each other.
- A public demo that needs no sign-in, runs on PostgreSQL, and resets itself every day with three sample checks.
- Automated checks: 79 unit tests, an API contract check over 29 operations, persistence, migration, deployment and demo-reset checks, runs on PostgreSQL 16, and a live check against the ILMU API.
- Runs within a 512 MiB server: measured at about 125 MiB at start and 385 MiB at peak with OCR and several uploads at once.

## Known limits

- Tested only with synthetic documents so far; real supplier formats, blurry photos and handwriting still need testing.
- Original documents are stored in PostgreSQL rather than private object storage.
- No email password reset yet; an admin resets passwords.
- The public demo is shared by everyone who opens it until the daily reset, so it must only be used with sample documents.
- On the free hosting plan, the first visit after a quiet period can take 30 to 60 seconds to load.
