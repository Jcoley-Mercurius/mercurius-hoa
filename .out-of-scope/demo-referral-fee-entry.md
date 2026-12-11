# A Referral Fee entry in the Heron Reach demo

The Heron Reach demo has no **Referral Fee** entry, and the seed won't make one.

A fee opens only when the signed **Contract** is attached to a referred **Selection** (D-201). The seed has one **Bid Request**, the landscape re-bid, which stays **Open** by design (D-155): the demo shows the **Manager** gathering **Bids** into a comparison, not the outcome. To get a fee, the seed would need a second **Bid Request** taken all the way through:
- **Candidates**, a referred **Bid**, a **Selection** and a signed **Contract**;
- probably the list of **Bids** received in the **Owner Area**;
- one of D-154's five **Contracts** re-cast as that **Bid Request**'s outcome, which would then show the **Manager** "Mercurius receives a Referral Fee from this Vendor" (D-206).

## Why this is out of scope

That's a lot of new story to show one screen in the **Staff Console**. The demo is aimed at **Managers**, and its success test is about their work (D-005). The extra **Bid Request** and the fee disclosure on a **Contract** would add things a **Manager** watching has to have explained.

The ledger still handles demo entries (D-152, D-205), so a later seed can add one without rework. Tests that need a fee, such as the accessibility sweep (#140), make their own through a shared test helper.

## Prior requests

- #128: "Heron Reach seed has no demo Referral Fee entry"
