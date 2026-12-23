import { NextResponse } from "next/server";
import { isAuthed } from "./auth";

export function ok<T>(data: T, init?: number) {
  return NextResponse.json(data, { status: init ?? 200 });
}

export function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

type Opts = { public?: boolean };

/** Wraps an API handler: requires a signed-in session (unless public) and turns exceptions into JSON errors. */
export function handle<A extends unknown[]>(fn: (...args: A) => Promise<Response>, opts: Opts = {}) {
  return async (...args: A): Promise<Response> => {
    try {
      if (!opts.public && !(await isAuthed())) return fail("Not signed in", 401);
      return await fn(...args);
    } catch (e) {
      const message = e instanceof Error ? e.message : "Unexpected error";
      return fail(message, 500);
    }
  };
}

export type Ctx<P extends string = "id"> = { params: Promise<Record<P, string>> };
