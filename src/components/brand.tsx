import Image from "next/image";
import Link from "next/link";

export function Brand({ dark = false, href = "/", className }: { dark?: boolean; href?: string; className?: string }) {
  return (
    <Link href={href} className={className} aria-label={href === "/" ? "WADE landing page" : "WADE workspace home"}>
      <Image src={dark ? "/brand/wade-logo-dark.svg" : "/brand/wade-logo.svg"} width={144} height={45} alt="WADE" unoptimized priority />
    </Link>
  );
}

export function Mark({ size = 32 }: { size?: number }) {
  return <Image src="/brand/wade-icon.svg" width={size} height={size} alt="" unoptimized />;
}
