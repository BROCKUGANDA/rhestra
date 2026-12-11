import Link from "next/link";
import { RhestraSymbol } from "@/components/glyphs/RhestraLogo";
import { Button } from "@/components/primitives/ui";

export default function NotFound() {
  return (
    <div className="mx-auto flex max-w-[640px] flex-col items-center py-20 text-center">
      <RhestraSymbol size={48} />
      <div className="num mt-8 text-[13px] text-mist">404 · state not found</div>
      <h1 className="mt-3 font-display text-[26px] font-semibold text-porcelain">
        No commitment at this address
      </h1>
      <p className="mt-3 max-w-md text-[14px] leading-relaxed text-mist">
        The route you followed does not exist in the protocol index. Nothing was mutated - every
        validator guard holds even for requests to nowhere.
      </p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <Link href="/">
          <Button variant="primary">Back to the Overview</Button>
        </Link>
        <Link href="/exchange">
          <Button variant="secondary">Open the Exchange</Button>
        </Link>
      </div>
    </div>
  );
}
