// A chat box built like Messenger's: Lexical, where Enter sends.
import { registerRichText } from "@lexical/rich-text";
import { $getRoot, createEditor, KEY_ENTER_COMMAND } from "lexical";

const box = document.querySelector("#chat");
const editor = createEditor({ namespace: "chat", onError: (e) => (window.failure = String(e)) });
window.sent = 0;
editor.setRootElement(box);
registerRichText(editor);
editor.registerCommand(KEY_ENTER_COMMAND, () => ++window.sent > 0, 4);
box.addEventListener("keydown", (e) => e.key === "Enter" && window.sent++);
/** What the site itself believes was typed, not just what is on screen. */
window.draft = () => editor.getEditorState().read(() => $getRoot().getTextContent());
document.body.dataset.via = "editor";
