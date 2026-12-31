/** The motor currently being dragged (dataTransfer data is unreadable during dragover, so it is kept here). */
export const motorDrag: { key: string | null } = { key: null }

/** The part type being dragged from the parts palette. */
export const paletteDrag: { type: string | null } = { type: null }
