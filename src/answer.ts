import { getGenerativeModel, InferenceMode } from "firebase/ai";
import { DEFAULT_CLOUD_MODEL } from "./extract";
import { ai } from "./firebase";
import { buildPrompt, type Retrieved } from "./retrieve";
export { retrieve } from "./retrieve";

/** Simple lookups try on-device; trends, phones and big prompts (on-device cap is 9,216 tokens) go to the cloud. */
export async function answer(question: string, r: Retrieved, memory: { q: string; answer?: string }[], canDevice: boolean) {
  const prompt = buildPrompt(question, r, memory);
  const cloud = !canDevice || r.trend || prompt.length / 4 > 6000;
  const model = getGenerativeModel(ai, { mode: cloud ? InferenceMode.ONLY_IN_CLOUD : InferenceMode.PREFER_ON_DEVICE, inCloudParams: { model: DEFAULT_CLOUD_MODEL } });
  const res = await model.generateContent(prompt);
  return { text: res.response.text().trim(), source: res.response.inferenceSource === "on_device" ? "on-device" : "cloud" };
}
