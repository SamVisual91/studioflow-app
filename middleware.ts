import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

export function middleware(request: NextRequest) {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-pathname", request.nextUrl.pathname);

  return NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });
}

export const config = {
  // The photo route authenticates itself and doesn't use x-pathname. Avoid
  // cloning (and truncating) its multipart requests in the 10 MB proxy buffer.
  matcher: ["/((?!api/projects/[^/]+/deliverables/photos$|_next/static|_next/image|favicon.ico|.*\\..*).*)"],
};
