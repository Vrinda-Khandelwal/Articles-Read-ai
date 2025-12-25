import dotenv from "dotenv";
dotenv.config();

import axios from "axios";
import * as cheerio from "cheerio";
import { Groq } from "groq-sdk";

const groq = new Groq({
  apiKey: process.env.GROQ_API_KEY,
});

// ---------------- CONFIG ----------------
const LARAVEL_API = process.env.LARAVEL_API;
const SERP_API_KEY = process.env.SERPAPI_KEY;
const SERP_API_URL = "https://serpapi.com/search.json";
// ---------------------------------------

async function fetchLatestArticle() {
  try {
    const res = await axios.get(`${LARAVEL_API}/articles/latest`);
    return res.data;
  } catch {
    console.error("❌ Failed to fetch latest article");
    return null;
  }
}

async function aiArticleExists(sourceUrl) {
  const res = await axios.get(`${LARAVEL_API}/articles`);
  return res.data.some(
    article => article.type === 'ai' && article.source_url === sourceUrl
  );
}


async function searchWithSerpApi(query) {
  try {
    const res = await axios.get(SERP_API_URL, {
      params: {
        q: query,
        engine: "google",
        num: 5,
        api_key: SERP_API_KEY,
      },
    });

    return res.data.organic_results || [];
  } catch (err) {
    console.error("❌ SerpAPI Error:", err.response?.data || err.message);
    return [];
  }
}

async function scrapeArticle(url) {
  try {
    const res = await axios.get(url, { timeout: 10000 });
    const $ = cheerio.load(res.data);

    let text = "";
    $("p").each((_, el) => {
      text += $(el).text() + "\n";
    });

    return text.trim().slice(0, 2500);
  } catch {
    return "";
  }
}

async function generateAIArticle(originalTitle, referenceTexts) {
  const prompt = `
You are a professional SEO content writer.

Rewrite and expand the article titled:
"${originalTitle}"

Rules:
- 100% original
- SEO optimized
- Human friendly
- Use H1, H2, H3
- Minimum 900 words
- No competitor names
- No copying

STRICT OUTPUT FORMAT:

Title: <title here>

Content:
<full article content>

REFERENCE MATERIAL:
${referenceTexts}
`;

  const response = await groq.chat.completions.create({
    model: "llama-3.1-8b-instant",
    messages: [
      { role: "system", content: "You write high-quality SEO articles." },
      { role: "user", content: prompt },
    ],
  });

  return response.choices[0].message.content;
}

async function saveAIArticle(title, content, source_url, references) {
  await axios.post(`${LARAVEL_API}/articles/ai`, {
    title,
    content,
    source_url: originalArticle.source_url,
    references,
  });
}

// ---------------- MAIN ----------------

async function main() {
  console.log("Fetching latest article...");
  const data = await fetchLatestArticle();
  const originalArticle = Array.isArray(data) ? data[0] : data;

  if (!originalArticle?.title) {
    console.log("❌ No valid original article found");
    console.log("Received:", data);
    return;
  }

  console.log("Original Article:", originalArticle.title);

  console.log("Searching Google...");
  const searchResults = await searchWithSerpApi(originalArticle.title);

  if (!searchResults.length) {
    console.log("❌ No Google results found");
    return;
  }

  let referenceTexts = "";
  let referenceUrls = [];

  for (const item of searchResults) {
    const content = await scrapeArticle(item.link);
    if (content.length > 300) {
      referenceTexts += content + "\n\n";
      referenceUrls.push(item.link);
    }
  }

  if (!referenceTexts) {
    console.log("❌ Failed to scrape references");
    return;
  }

  const alreadyGenerated = await aiArticleExists(originalArticle.source_url);

  if (alreadyGenerated) {
    console.log("⚠️ AI article already exists. Skipping generation.");
    return;
  }

  console.log("Calling GROQ AI...");

  const aiText = await generateAIArticle(originalArticle.title, referenceTexts);

  // -------- SAFE PARSING --------
  let aiTitle = originalArticle.title + " (AI Enhanced)";
  let aiContent = aiText.trim();

  // Try to extract title from markdown (**Title**)
  const titleLine = aiText.split("\n").find(line =>
    line.startsWith("**") && line.endsWith("**")
  );

  if (titleLine) {
    aiTitle = titleLine.replace(/\*\*/g, "").trim();
    aiContent = aiText.replace(titleLine, "").trim();
  }

  console.log("AI Title:", aiTitle);


  console.log("Saving AI article to Laravel...");
  await saveAIArticle(
    aiTitle,
    aiContent,
    originalArticle.source_url ?? null,
    referenceUrls
  );

  console.log("✅ AI article saved successfully");
}

main().catch((err) => {
  console.error("❌ ERROR:", err.message);
});
