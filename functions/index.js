const { onRequest } = require("firebase-functions/v2/https");
const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const { defineSecret } = require("firebase-functions/params");
const admin = require("firebase-admin");
const crypto = require("crypto");

admin.initializeApp();

const db = admin.firestore();
const INGEST_SECRET = defineSecret("TENDRO_INGEST_SECRET");

const REGION = "asia-south1";

exports.health = onRequest(
  { region: REGION },
  async (req, res) => {
    res.status(200).json({
      status: "OK",
      app: "TENDRO",
      project: "tendro-6b098"
    });
  }
);

exports.ingestTenderBatch = onRequest(
  {
    region: REGION,
    maxInstances: 5,
    secrets: [INGEST_SECRET]
  },
  async (req, res) => {
    try {
      if (req.method !== "POST") {
        return res.status(405).json({ error: "POST required" });
      }

      const auth = req.headers.authorization || "";
      const expected = `Bearer ${INGEST_SECRET.value()}`;

      if (auth !== expected) {
        return res.status(401).json({ error: "Unauthorized" });
      }

      const tenders = req.body?.tenders;

      if (!Array.isArray(tenders)) {
        return res.status(400).json({
          error: "tenders must be an array"
        });
      }

      let inserted = 0;
      let updated = 0;
      let skipped = 0;

      for (const tender of tenders) {
        if (
          !tender ||
          !tender.tenderId ||
          !tender.title ||
          !tender.source
        ) {
          skipped++;
          continue;
        }

        const id = crypto
          .createHash("sha256")
          .update(`${tender.source}:${tender.tenderId}`)
          .digest("hex");

        const ref = db.collection("tenders").doc(id);
        const existing = await ref.get();

        const record = {
          ...tender,
          tenderId: String(tender.tenderId),
          title: String(tender.title),
          source: String(tender.source),
          updatedAt: admin.firestore.FieldValue.serverTimestamp()
        };

        if (!existing.exists) {
          record.createdAt =
            admin.firestore.FieldValue.serverTimestamp();
          record.status = tender.status || "NEW";
          await ref.set(record);
          inserted++;
        } else {
          await ref.set(record, { merge: true });
          updated++;
        }
      }

      return res.status(200).json({
        success: true,
        inserted,
        updated,
        skipped
      });

    } catch (error) {
      console.error("Tender ingestion error:", error);
      return res.status(500).json({
        error: "Tender ingestion failed"
      });
    }
  }
);

exports.sendNewTenderAlert = onDocumentCreated(
  {
    document: "tenders/{tenderId}",
    region: REGION,
    maxInstances: 5
  },
  async (event) => {
    const tender = event.data.data();

    const usersSnapshot = await db.collection("users").get();

    for (const userDoc of usersSnapshot.docs) {
      const tokenSnapshot = await userDoc.ref
        .collection("fcmTokens")
        .get();

      const tokens = tokenSnapshot.docs
        .map(doc => doc.data().token)
        .filter(token => typeof token === "string" && token.length > 0);

      for (let i = 0; i < tokens.length; i += 500) {
        const batch = tokens.slice(i, i + 500);

        try {
          await admin.messaging().sendEachForMulticast({
            tokens: batch,
            notification: {
              title: "New TENDRO Tender",
              body: String(tender.title || "New Tamil Nadu tender")
                .substring(0, 150)
            },
            data: {
              tenderId: String(tender.tenderId || ""),
              source: String(tender.source || "")
            }
          });
        } catch (error) {
          console.error("FCM notification error:", error);
        }
      }
    }
  }
);