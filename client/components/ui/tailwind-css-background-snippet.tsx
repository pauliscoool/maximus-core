/**
 * Reference React + shadcn version (not bundled on the live dashboard).
 * The Cursor Agents page loads the CSS port instead — see README.md.
 */
import { cn } from "@/lib/utils";

export const Hero = ({ className }: { className?: string }) => {
  return (
    <div className={cn("w-full relative h-full min-h-[320px]", className)} aria-hidden="true">
      <div className="absolute inset-0">
        <div className="absolute inset-0 -z-10 h-full w-full [background:radial-gradient(125%_125%_at_50%_10%,#000_40%,#63e_100%)]" />
      </div>
    </div>
  );
};

export default Hero;
