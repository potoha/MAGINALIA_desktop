/** Screens of the real Capture and Reviewer, taken with a specimen page made for this (not a scan of a book). */
import book from "./pictures/capture-1-book.jpg?url";
import photo from "./pictures/capture-2-photo.jpg?url";
import select from "./pictures/capture-3-select.jpg?url";
import send from "./pictures/capture-4-send.jpg?url";
import intake from "./pictures/capture-5-import.jpg?url";
import approve from "./pictures/capture-6-approve.jpg?url";

export const PICTURES: Readonly<Record<string, string>> = {
  "capture-1-book": book,
  "capture-2-photo": photo,
  "capture-3-select": select,
  "capture-4-send": send,
  "capture-5-import": intake,
  "capture-6-approve": approve
};
