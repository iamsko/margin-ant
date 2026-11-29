import TaskItem from "@tiptap/extension-task-item";

/** A checklist line that can also be a heading. */
export const ChecklistItem = TaskItem.extend({
  content: "(paragraph|heading) block*",
});
