# SemakBelian: hackathon submission

**Repository:** https://github.com/derrick0214/SemakBelian

## Project description

**SemakBelian** ("check the purchase" in Malay) helps Malaysian food and beverage businesses stop paying for what they did not order or receive.

Restaurants pay supplier invoices every day, usually without matching them line by line against the purchase order (PO) and the signed delivery order (DO). SemakBelian does that three-way match for them, with three AI agents and the finance team in control:

- **Document Agent** reads the PO, DO and invoice from PDFs, scans or phone photos. Scans and photos are read by the **ILMU vision model (`ilmu-vision-v1.3`)**. When a supplier names a product differently ("Minyak Masak 5L" for "Cooking Oil 5L"), **ILMU (`ilmu-mini-v3.3`)** suggests the matching PO line for finance to confirm.
- **Audit Agent** compares every line with fixed, auditable rules (decimal money, never AI arithmetic), investigates each difference, and links every figure back to the page of the original document it came from. ILMU drafts the explanation and a message to the supplier in English, Bahasa Malaysia or Chinese; any figure the rules did not calculate is rejected.
- **Intelligence Agent** builds a price history from approved invoices only and uses ILMU to write purchasing and negotiation advice from those facts.

Finance decides: an invoice cannot be approved until every difference is explained, a supplier invoice can be approved only once, and every agent step is logged. Each request to ILMU is sent with `X-ILMU-No-Capture`, and ILMU processes data in Malaysia.

**Example (in the demo):** an invoice charges 20 cartons of cooking oil at RM45.00; the PO agreed RM40.00 and the signed DO shows 18 cartons. SemakBelian shows RM180.00 to query: RM90.00 for 2 cartons not delivered and RM90.00 for the price above the PO.

**Built with:** React, TypeScript, Node.js, PostgreSQL (Neon, Singapore region), ILMU API (chat, vision, text to speech for the demo narration).

## User testing

So far SemakBelian has only been tested by our team, with synthetic sample documents. Our next step is to have a food and beverage operator outside the team use it with anonymised supplier documents, and to record how long their manual check takes today, the differences SemakBelian finds, and their feedback.

## What works today

- Upload, extraction, three-way match, audit, hold and approval, CSV export, price history, agent activity log.
- Workspaces for different businesses are isolated from each other.
- Automated checks: 54 unit tests, an API contract check over 22 operations, persistence, migration and deployment checks, and a live check against the ILMU API.

## Known limits

- No personal accounts yet: a workspace shares one sign-in token.
- Original documents are stored in PostgreSQL rather than private object storage.
- Tested only with synthetic documents so far; real supplier formats, blurry photos and handwriting still need testing.
