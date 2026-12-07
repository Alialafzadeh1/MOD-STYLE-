import { GoogleGenAI } from '@google/genai';

export interface ServiceCatalogItem {
  id: number;
  slug: string;
  nameFa: string;
  nameEn: string;
  descriptionFa: string;
  durationMinutes: number;
  priceToman: number | null;
  imageUrl: string | null;
  styleTags: string | null;
  followUpDays: number | null;
}

export interface StyleMatchResult {
  service: ServiceCatalogItem;
  score: number; // cosine similarity in [0, 1]
  matchPercent: number;
  matchedLabel: string;
}

const embeddingCache = new Map<string, number[]>();

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('کلید سرویس هوش مصنوعی (GEMINI_API_KEY) روی سرور تنظیم نشده است.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  return dot / denom;
}

async function getServiceEmbedding(
  ai: GoogleGenAI,
  service: ServiceCatalogItem,
): Promise<number[]> {
  const signature = `${service.id}:${service.nameFa}:${service.descriptionFa}:${service.styleTags || ''}`;
  const cached = embeddingCache.get(signature);
  if (cached) return cached;

  const text = [
    `خدمت آرایشگاه مردانه: ${service.nameFa} (${service.nameEn})`,
    service.descriptionFa,
    service.styleTags ? `ویژگی‌ها و استایل‌ها: ${service.styleTags}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const result = await ai.models.embedContent({
    model: 'gemini-embedding-2',
    contents: [text],
  });

  const vector = result.embeddings?.[0]?.values;
  if (!vector || vector.length === 0) {
    throw new Error('پاسخ معتبری از مدل بردارسازی دریافت نشد.');
  }
  embeddingCache.set(signature, vector);
  return vector;
}

/**
 * Ranks active MOD STYLE services against a user's Persian/English text query
 * and/or uploaded reference hairstyle/beard image using `gemini-embedding-2`
 * and cosine similarity.
 */
export async function matchServicesMultimodal(params: {
  queryText?: string;
  imageBase64?: string;
  imageMimeType?: string;
  catalog: ServiceCatalogItem[];
}): Promise<StyleMatchResult[]> {
  const { queryText, imageBase64, imageMimeType, catalog } = params;
  const trimmed = (queryText || '').trim();

  if (!trimmed && !imageBase64) {
    throw new Error('لطفاً توضیح استایل دلخواه یا تصویر نمونه را وارد کنید.');
  }

  const ai = getGeminiClient();

  const queryParts: Array<
    string | { inlineData: { data: string; mimeType: string } }
  > = [];

  if (trimmed) {
    queryParts.push(trimmed);
  }
  if (imageBase64 && imageMimeType) {
    queryParts.push({
      inlineData: {
        data: imageBase64,
        mimeType: imageMimeType,
      },
    });
  }

  // Embed query and catalog entries using gemini-embedding-2
  const [queryRes, serviceVectors] = await Promise.all([
    ai.models.embedContent({
      model: 'gemini-embedding-2',
      contents: queryParts,
    }),
    Promise.all(catalog.map((svc) => getServiceEmbedding(ai, svc))),
  ]);

  const queryVectors = (queryRes.embeddings || [])
    .map((e) => e.values)
    .filter((v): v is number[] => Array.isArray(v) && v.length > 0);

  if (queryVectors.length === 0) {
    throw new Error('خطا در تحلیل برداری درخواست. لطفاً دوباره تلاش کنید.');
  }

  // If both text and image were passed, combine their normalized embeddings
  let combinedQuery: number[];
  if (queryVectors.length === 1) {
    combinedQuery = queryVectors[0];
  } else {
    const dim = queryVectors[0].length;
    combinedQuery = new Array(dim).fill(0);
    for (const vec of queryVectors) {
      let norm = 0;
      for (let i = 0; i < dim; i++) norm += vec[i] * vec[i];
      norm = Math.sqrt(norm) || 1;
      for (let i = 0; i < dim; i++) combinedQuery[i] += vec[i] / norm;
    }
  }

  const ranked = catalog.map((service, idx) => {
    const rawScore = cosineSimilarity(combinedQuery, serviceVectors[idx]);
    const clamped = Math.max(0, Math.min(1, rawScore));
    const matchPercent = Math.round(clamped * 100);
    let matchedLabel = 'مرتبط';
    if (matchPercent >= 72) matchedLabel = 'تطابق بسیار بالا';
    else if (matchPercent >= 58) matchedLabel = 'پیشنهاد مناسب';
    else if (matchPercent >= 45) matchedLabel = 'گزینه مکمل';

    return {
      service,
      score: Number(clamped.toFixed(4)),
      matchPercent,
      matchedLabel,
    };
  });

  ranked.sort((a, b) => b.score - a.score);
  return ranked;
}
