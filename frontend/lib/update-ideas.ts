import type { ClassUpdateKind } from "@/lib/api/teacher";

export interface UpdateIdea { name: string; kind: ClassUpdateKind; title: string; message: string }

/** Ready texts for what a class teacher writes most often. The parts in [brackets] are filled in by the teacher. */
export const UPDATE_IDEAS: UpdateIdea[] = [
  { name: "After an event", kind: "update", title: "[Event]: how it went", message: "Dear parents, our class took part in [event] on [day]. The children [what they did], and they worked well together. Special mention: [names]. Thank you for your support at home." },
  { name: "Before an event", kind: "announcement", title: "[Event] on [date]", message: "Dear parents, [event] is on [date] from [time]. Children should come in [dress] and bring [items]. Please tell me by [day] if your child cannot take part." },
  { name: "This week in class", kind: "update", title: "What we learned this week", message: "This week we covered [topics]. Next week we begin [topic]. At home, please ask your child to explain [idea] to you in their own words; it helps them remember it." },
  { name: "Test coming up", kind: "reminder", title: "[Subject] test on [date]", message: "There is a [subject] test on [date]. Portion: [chapters]. Twenty minutes of revision a day until then will be enough. Please send me your child's doubts." },
  { name: "Bring to school", kind: "reminder", title: "Please send [items] on [date]", message: "Dear parents, please send [items] with your child on [date] for [activity]. Please write your child's name on them." },
  { name: "Parent-teacher meeting", kind: "announcement", title: "Parent-teacher meeting on [date]", message: "Dear parents, our parent-teacher meeting is on [date] between [time]. We will go through your child's progress and notebooks. If you cannot come, please message me for another time." },
  { name: "Well done", kind: "update", title: "Well done, [class]!", message: "I am proud of our class for [achievement]. Every child had a part in it. Please tell your child so at home today." },
];

/** The parts the teacher has still to fill in. */
export const blanksIn = (text: string): string[] => [...new Set(text.match(/\[[^\]\n]{1,40}\]/g) ?? [])];
