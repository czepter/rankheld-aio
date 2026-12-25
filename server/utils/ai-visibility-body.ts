import { z } from "zod";

import {
  AI_VISIBILITY_MAX_ACTIVE_QUESTIONS,
  AI_VISIBILITY_MAX_BRAND_LENGTH,
  AI_VISIBILITY_MAX_BRAND_VARIANTS,
  AI_VISIBILITY_MAX_QUESTION_LENGTH,
  AI_VISIBILITY_MIN_QUESTION_LENGTH,
} from "~~/shared/utils/ai-visibility";

const questionText = z
  .string()
  .trim()
  .min(AI_VISIBILITY_MIN_QUESTION_LENGTH)
  .max(AI_VISIBILITY_MAX_QUESTION_LENGTH);

/** The consent of a cost-raising action (`AiVisibilityCostConsent`). */
const consent = {
  maxCostUsd: z.number().nonnegative().finite().optional(),
  confirmed: z.boolean().optional(),
};

/** The keys of the AI searches the shown amount included. */
const engines = z.array(z.string().max(50)).max(20);

const brand = z.string().trim().max(AI_VISIBILITY_MAX_BRAND_LENGTH);

export const aiVisibilitySettingsBodySchema = z.strictObject({
  enabled: z.boolean(),
  locationCode: z.number().int().positive(),
  languageCode: z.string().trim().min(2).max(10),
  brandName: brand.min(1),
  // Empty entries and duplicates are dropped by the service.
  brandVariants: z.array(brand).max(AI_VISIBILITY_MAX_BRAND_VARIANTS),
  // Required when switching on; the service says so.
  engines: engines.optional(),
  ...consent,
});

export const aiVisibilityConfirmBodySchema = z.strictObject({
  engines,
  ...consent,
});

export const aiVisibilityQuestionBodySchema = z.strictObject({
  text: questionText,
  ...consent,
});

export const aiVisibilityQuestionPatchSchema = z
  .strictObject({
    text: questionText.optional(),
    state: z.enum(["active", "paused"]).optional(),
    ...consent,
  })
  .refine((body) => body.text !== undefined || body.state !== undefined, {
    message: "Nothing to change",
  });

export const aiVisibilityCostPreviewQuerySchema = z.strictObject({
  activeQuestions: z.coerce
    .number()
    .int()
    .min(1)
    .max(AI_VISIBILITY_MAX_ACTIVE_QUESTIONS),
  scope: z.enum(["confirm"]).optional(),
});
