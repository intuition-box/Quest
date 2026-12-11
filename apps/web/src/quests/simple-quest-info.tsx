import { useQuestAtom } from "./use-quests";

interface SimpleQuestInfoProps {
  /** quest atom bytes32 term_id */
  questId: string;
  isExpanded?: boolean;
  onToggle?: () => void;
}

export const SimpleQuestInfo = ({ questId }: SimpleQuestInfoProps) => {
  const { atom, ipfs, isLoading, isLoadingIpfs, error, notFound } =
    useQuestAtom(questId);

  if (error) {
    console.error("Error loading quest:", error);
    return <div>This quest couldn’t be loaded</div>;
  }

  const name = atom?.label || ipfs?.name;

  return (
    <div className="text-contrast">
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-semibold">
            {isLoading
              ? "Loading..."
              : notFound
                ? "Quest not found"
                : name || "No name available"}
          </h2>
        </div>
        <div className="text-muted">
          {isLoading
            ? "Loading..."
            : ipfs?.description ||
              (isLoadingIpfs
                ? "Fetching description..."
                : "No description available")}
        </div>
      </div>
    </div>
  );
};
