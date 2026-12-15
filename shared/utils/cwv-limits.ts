/*
 * Upper bounds of a "good" and of a "needs improvement" lab value, shared by
 * the server (averages of an audit run) and the app (bars per page), so both
 * rate a page the same way. TBT is the lab stand-in for INP.
 */
export const GOOD_LCP_S = 2.5;
export const OK_LCP_S = 4;
export const GOOD_CLS = 0.1;
export const OK_CLS = 0.25;
export const GOOD_TBT_MS = 200;
export const OK_TBT_MS = 600;
