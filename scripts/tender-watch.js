const admin = require("firebase-admin");
const admin = require("firebase-admin");
const crypto = require("crypto");
const https = require("https");

admin.initializeApp();
const db = admin.firestore();

const API = "https://api.reclaim.city/tenders/v1/tenders";

const STATIONS = [
  "NCTPS", "NCTPP", "NORTH CHENNAI THERMAL",
  "MTPS", "METTUR THERMAL",
  "TTPS", "TUTICORIN THERMAL",
  "VALLUR", "NEYVELI", "ENNORE",
  "UDANGUDI", "BASIN BRIDGE",
  "KUNDAH", "KADAMPARAI", "MOYAR",
  "PYKARA", "SINGARA", "SHOLAYAR",
  "ALIYAR", "KODAYAR", "PAPANASAM",
  "PERIYAR", "SURULIYAR", "LOWER METTUR"
];

function getJson(url) {
  return new Promise((resolve, reject) => {
    https.get(url, {
      headers: { "User-Agent": "TENDRO/1.0" }
    }, res => {
      let data = "";

      res.on("data", chunk => data += chunk);

      res.on("end", () => {
        if (res.statusCode !== 200) {
          return reject(new Error("HTTP " + res.statusCode));
        }

        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(e);
        }
      });
    }).on("error", reject);
  });
}

function matchesStation(t) {
  const p = t.portal_fields || {};

  const text = [
    t.title,
    t.short_name,
    t.work_description,
    t.organisation,
    ...(t.organisation_path || []),
    t.location,
    p["Organisation Chain"],
    p["Location"]
  ].join(" ").toUpperCase();

  const excluded = [
    "TOWN PANCHAYAT",
    "VILLAGE PANCHAYAT",
    "PANCHAYAT UNION",
    "MUNICIPALITY",
    "RURAL DEVELOPMENT"
  ];

  if (excluded.some(x => text.includes(x))) {
    return false;
  }

  return STATIONS.some(s => text.includes(s));
}

async function sendNewTenderNotification(tender) {
  const users = await db.collection("users").get();

  let tokens = [];

  for (const user of users.docs) {
    const tokenDocs = await user.ref.collection("fcmTokens").get();

    for (const doc of tokenDocs.docs) {
      const token = doc.data().token;

      if (typeof token === "string" && token.length > 0) {
        tokens.push(token);
      }
    }
  }

  tokens = [...new Set(tokens)];

  if (tokens.length === 0) {
    console.log("No FCM tokens found. Notification not sent.");
    return false;
  }

  let successCount = 0;
  let failureCount = 0;

  for (let i = 0; i < tokens.length; i += 500) {
    const batch = tokens.slice(i, i + 500);

    // DATA-ONLY FCM MESSAGE.
    // TendroMessagingService creates the Android notification.
    const response = await admin.messaging().sendEachForMulticast({
      tokens: batch,
      data: {
        title: "New TENDRO Tender",
        tenderTitle: String(
          tender.title || "New Tamil Nadu tender"
        ).substring(0, 150),
        tenderId: String(tender.tenderId || ""),
        source: String(tender.source || ""),
        tenderUrl: String(tender.tenderUrl || "")
      }
    });

    successCount += response.successCount;
    failureCount += response.failureCount;
  }

  console.log(
    "FCM result - Success:", successCount,
    "Failed:", failureCount
  );

  return successCount > 0;
}

async function saveTender(t) {
  const detail = await getJson(t.api_url);
  const p = detail.portal_fields || {};

  const tenderId = String(detail.tender_id || t.tender_id);

  if (!tenderId) return;

  const docId = crypto.createHash("sha256")
    .update("TN_TENDERS_ARCHIVE:" + tenderId)
    .digest("hex");

  const ref = db.collection("tenders").doc(docId);
  const old = await ref.get();

  const record = {
    tenderId,
    referenceNumber: detail.reference_number || "",
    title: detail.title || "",
    description: detail.work_description || "",
    organisation: detail.organisation || "",
    station: detail.location || "",
    category: detail.product_category || detail.category || "",
    emd: detail.emd_raw || p["EMD Amount in ₹"] || "",
    tenderFee: detail.fee_raw || p["Tender Fee in ₹"] || "",
    tenderValue: detail.value_inr || null,
    publishedAt: detail.published_at || "",
    closingAt: detail.closing_at || "",
    openingAt: detail.opening_at || "",
    status: detail.status || "",
    tenderUrl: detail.page_url || "",
    officialPortal: "https://tntenders.gov.in/",
    source: "TN_TENDERS_ARCHIVE",

    documents: (detail.documents || []).map(d => ({
      filename: d.filename || "",
      section: d.section || "",
      downloadUrl: d.download_url || "",
      viewUrl: d.view_url || ""
    })),

    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  };

  if (!old.exists) {
    record.createdAt = admin.firestore.FieldValue.serverTimestamp();
    record.statusInTendro = "NEW";
  }

  await ref.set(record, { merge: true });

  if (!old.exists) {
    console.log("New tender inserted:", tenderId);

    try {
      const sent = await sendNewTenderNotification(record);

      if (sent) {
        await ref.update({
          notificationSentAt:
            admin.firestore.FieldValue.serverTimestamp()
        });
      }
    } catch (error) {
      console.error(
        "FCM notification failed:",
        error.message
      );
    }
  } else {
    console.log("Updated:", tenderId);
  }
}

async function main() {
  console.log("TENDRO live tender fetch started");

  const seen = new Set();
  let saved = 0;

  for (const query of [
    "NCTPS", "MTPS", "TTPS",
    "Vallur", "Neyveli", "Udangudi"
  ]) {
    let url = API + "?q=" +
      encodeURIComponent(query) +
      "&status=live&limit=100";

    while (url) {
      let result;

      try {
        result = await getJson(url);
      } catch (error) {
        console.error(
          "API page skipped:",
          query,
          error.message
        );
        break;
      }

      for (const t of result.results || []) {
        if (!t.tender_id || seen.has(t.tender_id)) {
          continue;
        }

        seen.add(t.tender_id);

        if (!matchesStation(t)) {
          continue;
        }

        try {
          await saveTender(t);
          saved++;
        } catch (e) {
          console.error(
            "Tender error:",
            t.tender_id,
            e.message
          );
        }
      }

      url = result.next || null;
    }
  }

  console.log("TENDRO completed. Saved:", saved);
}

main().catch(error => {
  console.error("TENDRO error:", error);
  process.exit(1);
});
