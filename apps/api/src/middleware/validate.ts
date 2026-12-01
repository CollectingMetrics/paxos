import type { Request } from "express";
import { z } from "zod";
import { badRequest } from "../lib/errors.js";

/** Parse request input with a zod schema, or throw a 400 with a readable message. */
export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const first = result.error.issues[0];
    const where = first?.path.length ? `${first.path.join(".")}: ` : "";
    throw badRequest(`${where}${first?.message ?? "Invalid input"}`, "VALIDATION_ERROR");
  }
  return result.data;
}

export const body = <T extends z.ZodType>(req: Request, schema: T) => parse(schema, req.body);
export const params = <T extends z.ZodType>(req: Request, schema: T) => parse(schema, req.params);
export const query = <T extends z.ZodType>(req: Request, schema: T) => parse(schema, req.query);

export const IdParam = z.object({ id: z.uuid() });
