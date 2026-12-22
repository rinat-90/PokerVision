// Separate process that runs card and amount recognition on one recording:
//   worker <recording.mov> <cards.json> <card profile> <card templates> <numbers.json> <number profile> <number templates>
// Reads only the recording and its frame timestamps.
import { writeFileSync } from "node:fs";
import { loadProfile, loadTemplates, recognizeRecording } from "@poker-vision/card-recognition";
import { loadNumberProfile, loadNumberTemplates, recognizeNumbersRecording } from "@poker-vision/numeric-recognition";

const [recording, cardsOut, profilePath, templatesPath, numbersOut, numberProfilePath, numberTemplatesPath] = process.argv.slice(2);
if (!recording || !cardsOut || !profilePath || !templatesPath || !numbersOut || !numberProfilePath || !numberTemplatesPath) {
  console.error("usage: worker <recording> <cards out> <card profile> <card templates> <numbers out> <number profile> <number templates>");
  process.exit(2);
}
const progress = (phase: "cards" | "amounts") => (done: number, total: number) => process.stdout.write(`${JSON.stringify({ type: "progress", phase, done, total })}\n`);
async function main(): Promise<void> {
  const cards = await recognizeRecording(recording as string, { profile: loadProfile(profilePath), templates: loadTemplates(templatesPath), onProgress: progress("cards") });
  writeFileSync(cardsOut as string, `${JSON.stringify(cards)}\n`);
  const numbers = await recognizeNumbersRecording(recording as string, {
    profile: loadNumberProfile(numberProfilePath), templates: loadNumberTemplates(numberTemplatesPath), onProgress: progress("amounts"),
  });
  writeFileSync(numbersOut as string, `${JSON.stringify(numbers)}\n`);
  process.stdout.write(`${JSON.stringify({ type: "done", states: cards.states.length, amountStates: numbers.states.length })}\n`);
}
main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
