/** Turns the boxes of a filled admission form into answers, wherever the boxes were read from. */
import { FORM, type AnswerBox, type PlacedField, type TickBox } from "@/lib/admission-form-layout";

export interface BoxRead { text: string; /** false: the office should look at it. */ sure: boolean }
export interface FormAnswers { fields: Record<string, string>; unsure: string[]; papers: string[] }

/** One field from its boxes and ticks. Two ticks where one is asked for is no answer. */
export function answerOf(field: PlacedField, box: (box: AnswerBox) => BoxRead, ticked: (tick: TickBox) => boolean): BoxRead {
  if (field.ticks.length) {
    const chosen = field.ticks.filter(ticked).map((tick) => tick.value);
    if (field.many) return { text: chosen.join(","), sure: true };
    return chosen.length > 1 ? { text: "", sure: false } : { text: chosen[0] ?? "", sure: true };
  }
  const parts = field.boxes.map(box);
  const texts = parts.map((part) => part.text.trim());
  if (texts.every((text) => !text)) return { text: "", sure: parts.every((part) => part.sure) };
  return { text: texts.join(texts.length > 1 ? " / " : ""), sure: parts.every((part) => part.sure) && texts.every(Boolean) };
}

export function collectAnswers(read: Map<string, BoxRead>): FormAnswers {
  const fields: Record<string, string> = {};
  const unsure: string[] = [];
  for (const field of FORM.fields) {
    const got = read.get(field.name);
    if (!got) continue;
    if (got.text) fields[field.name] = got.text;
    if (!got.sure) unsure.push(field.name);
  }
  const papers = (fields.papers ?? "").split(",").filter(Boolean);
  delete fields.papers;
  return { fields, unsure, papers };
}

/** Values of the PDF's own boxes, when a parent filled it in on a phone or computer. */
export function readFormFields(values: Map<string, string>): Map<string, BoxRead> | null {
  const ids = FORM.fields.flatMap((field) => [...field.boxes, ...field.ticks].map((b) => b.id));
  if (ids.filter((id) => values.has(id)).length < ids.length * 0.8) return null; // another PDF
  const read = new Map<string, BoxRead>();
  for (const field of FORM.fields) {
    read.set(field.name, answerOf(field, (box) => ({ text: values.get(box.id) ?? "", sure: true }), (tick) => !["", "Off"].includes(values.get(tick.id) ?? "")));
  }
  return read;
}
