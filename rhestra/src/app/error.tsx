"use client";

import { Button, ErrorState } from "@/components/primitives/ui";
import { RhestraSymbol } from "@/components/glyphs/RhestraLogo";

/** Route-level error boundary: the protocol state is untouched; retry safely. */
export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto flex max-w-[720px] flex-col items-center py-16 text-center">
      <RhestraSymbol size={44} />
      <div className="mt-6 w-full">
        <ErrorState
          title="This surface hit an unexpected error"
          detail={
            error.digest
              ? `Digest ${error.digest}. Protocol state is unaffected - no partial transaction was recorded. Retry, or return to the Exchange.`
              : "Protocol state is unaffected - no partial transaction was recorded. Retry, or return to the Exchange."
          }
          onRetry={reset}
        />
      </div>
    </div>
  );
}
