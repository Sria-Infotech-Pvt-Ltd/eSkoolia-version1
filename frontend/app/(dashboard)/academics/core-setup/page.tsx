import FoundationWorkspace from "@/components/academics/foundation/FoundationWorkspace";

/** ?step=1 to 5 opens the wizard on that step. */
export default function CoreSetupPage({ searchParams }: { searchParams: { step?: string } }) {
  return <FoundationWorkspace key={searchParams.step} initialStep={Number(searchParams.step)} />;
}
