import { z } from 'zod';

// The part of a step that AI may suggest; who does it, and what they may do, is the user's choice.

export const N8N_STEP_LIMITS = {
  inputBytes: 51_200,
  resultBytes: 1_048_576,
  dailyDefault: 20,
  dailyMax: 200,
  instructions: 8000,
  resultFields: 20,
} as const;

export const N8N_RESULT_FIELD_TYPES = ['text', 'number', 'boolean', 'list'] as const;
export const n8nResultFieldSchema = z
  .object({
    name: z
      .string()
      .regex(/^[a-z][a-z0-9_]{0,39}$/i, 'Tên trường chỉ gồm chữ không dấu, số và _')
      .refine((name) => !(name in {}), 'Tên trường này không dùng được'),
    type: z.enum(N8N_RESULT_FIELD_TYPES),
    required: z.boolean(),
    description: z.string().trim().max(300),
  })
  .strict();
export type N8nResultField = z.infer<typeof n8nResultFieldSchema>;

export const n8nResultFormatSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text') }).strict(),
  z
    .object({
      kind: z.literal('json'),
      fields: z
        .array(n8nResultFieldSchema)
        .min(1, 'Thêm ít nhất một trường')
        .max(N8N_STEP_LIMITS.resultFields)
        .refine(
          (fields) => new Set(fields.map(({ name }) => name)).size === fields.length,
          'Tên trường bị trùng',
        ),
    })
    .strict(),
]);
export type N8nResultFormat = z.infer<typeof n8nResultFormatSchema>;

export const suggestedN8nStepSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Nhập tên bước')
    .max(60)
    .regex(/^[^<>]+$/, 'Tên bước không được chứa < hoặc >'),
  instructions: z.string().trim().min(1, 'Nhập yêu cầu').max(N8N_STEP_LIMITS.instructions),
  result: n8nResultFormatSchema,
});
export type SuggestedN8nStep = z.infer<typeof suggestedN8nStepSchema>;
