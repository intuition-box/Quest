import { DelegationFlowDoc } from "@/docs/delegation-flow-doc";

/** Docs: how delegated voting works, for members who want to see the machinery. */
export default function Docs() {
  return (
    <div className="w-full py-6">
      <h1 className="text-3xl font-semibold tracking-tight text-white">Docs</h1>
      <p className="mt-2 max-w-[68ch] text-[15px] leading-relaxed text-ib-text">
        How a voice is delegated, who signs what, and why voting needs no popup
        once the setup is done.
      </p>
      <div className="mt-6">
        <DelegationFlowDoc />
      </div>
    </div>
  );
}
