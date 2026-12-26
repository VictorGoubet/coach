/** A title often names its sport already, in full or not. */
export const says = (title: string, type: string) => title.toLowerCase().includes(type.toLowerCase().slice(0, 4));

/** The words alone, on one line. */
export const plain = (text: string) => text.replace(/[*_#`]+/g, "").replace(/^\s*- /, "").replace(/\s*\n+\s*(- )?/g, " · ").trim();
