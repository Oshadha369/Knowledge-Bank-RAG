import type { components } from "@knowledge-bank/api-types";

type Schemas = components["schemas"];

// Friendly names for the generated contract types. Never redefine these by hand (D-06).
export type Profile = Schemas["Profile"];
export type ProfileUpdate = Schemas["ProfileUpdate"];
export type DataExport = Schemas["DataExport"];
export type Shelf = Schemas["Shelf"];
export type ShelfColor = Schemas["ShelfColor"];
export type ShelfIcon = Schemas["ShelfIcon"];
export type ShelfCreate = Schemas["ShelfCreate"];
export type ShelfUpdate = Schemas["ShelfUpdate"];
export type Document = Schemas["Document"];
export type DocumentStatus = Schemas["DocumentStatus"];
export type DocumentUpdate = Schemas["DocumentUpdate"];
export type UploadRequest = Schemas["UploadRequest"];
export type UploadTicket = Schemas["UploadTicket"];
export type SignedUrl = Schemas["SignedUrl"];
export type Highlight = Schemas["Highlight"];
export type HighlightColor = Schemas["HighlightColor"];
export type HighlightCreate = Schemas["HighlightCreate"];
export type HighlightUpdate = Schemas["HighlightUpdate"];
export type Rect = Schemas["Rect"];
export type Bookmark = Schemas["Bookmark"];
export type BookmarkCreate = Schemas["BookmarkCreate"];
export type Note = Schemas["Note"];
export type NoteCreate = Schemas["NoteCreate"];
export type NoteUpdate = Schemas["NoteUpdate"];
export type ReadingState = Schemas["ReadingState"];
export type ReadingStateInput = Schemas["ReadingStateInput"];
export type Chat = Schemas["Chat"];
export type Message = Schemas["Message"];
export type MessageCreate = Schemas["MessageCreate"];
export type Citation = Schemas["Citation"];
export type ErrorResponse = Schemas["ErrorResponse"];
export type ModelStatus = Schemas["ModelStatus"];
export type ModelStatusReport = Schemas["ModelStatusReport"];

export type StartEvent = Schemas["StartEvent"];
export type TokenEvent = Schemas["TokenEvent"];
export type DoneEvent = Schemas["DoneEvent"];
export type ErrorEvent = Schemas["ErrorEvent"];
