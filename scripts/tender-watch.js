const admin = require("firebase-admin");
const crypto = require("crypto");

admin.initializeApp();

const db = admin.firestore();

// Tamil Nadu power generation stations only
const ALLOWED_STATIONS = [
  "NCTPS",
  "MTPS",
  "TTPS",
  "VALLUR",
  "NEYVELI",
  "ENNORE SEZ",
  "UDANGUDI",
  "BASIN BRIDGE",
  "KUNDah",
  "KADAMPARAI",
  "MOYAR",
  "PYKARA",
  "SINGARA",
  "SHOLAYAR",
  "ALIYAR",
  "KODAYAR",
  "PAPANASAM",
  "PERIYAR",
  "SURULIYAR",
  "LOWER METTUR"
];

function isTamilNaduPowerTender(tender) {
  const text = [
    tender.title || "",
    tender.station || "",
    tender.description || ""
  ].join(" ").toUpperCase();

  return ALLOWED_STATIONS.some(station =>
    text.includes(station.toUpperCase())
  );
}

async function saveTender(tender) {
  if (!tender.tenderId || !tender.title || !tender.source) {
    console.log("Skipped incomplete tender");
    return;
  }

  if (!isTamilNaduPowerTender(tender)) {
    console.log("Skipped non-matching tender:", tender.tenderId);
    return;
  }

  const id = crypto
    .createHash("sha256")
    .update(`${tender.source}:${tender.tenderId}`)
    .digest("hex");

  const ref = db.collection("tenders").doc(id);
  const existing = await ref.get();

  await ref.set({
    ...tender,
    tenderId: String(tender.tenderId),
    title: String(tender.title),
    source: String(tender.source),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    ...(existing.exists ? {} : {
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      status: "NEW"
    })
  }, { merge: true });

  console.log(
    existing.exists ? "Updated:" : "Inserted:",
    tender.tenderId
  );
}

async function main() {
  console.log("TENDRO Tender Watch started");

  // Government portal adapter will be connected here.
  // No real tender data is fetched until that adapter is configured.

  console.log("No portal adapter configured yet.");
  console.log("TENDRO Tender Watch completed.");
}

main().catch(error => {
  console.error("TENDRO error:", error);
  process.exit(1);
});
