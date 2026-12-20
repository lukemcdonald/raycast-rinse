import { useEffect, useState } from "react";
import { type CleanResult } from "./utils/cleaner";
import { HUD_EMPTY, HUD_UNCHANGED, buildHudText, readAndClean } from "./utils/clipboard";
import {
  Action,
  ActionPanel,
  Clipboard,
  Color,
  Detail,
  Icon,
  closeMainWindow,
  showHUD,
  useNavigation,
} from "@raycast/api";

// Stays null (loading view) when there is nothing to review; the HUD then closes the window.
function useClipboardClean(): CleanResult | null {
  const [result, setResult] = useState<CleanResult | null>(null);

  useEffect(() => {
    readAndClean().then((outcome) => {
      if (outcome.status === "cleaned") {
        setResult(outcome.result);
        return;
      }
      showHUD(outcome.status === "empty" ? HUD_EMPTY : HUD_UNCHANGED).then(() => closeMainWindow());
    });
  }, []);

  return result;
}

function buildMarkdown(result: CleanResult): string {
  // A closing fence must be at least as long as the opening one, so outrun any backticks in the text.
  const longest = (result.cleaned.match(/`+/g) ?? []).reduce((max, run) => Math.max(max, run.length), 0);
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}\n${result.cleaned}\n${fence}`;
}

function CleanMetadata({ result }: { result: CleanResult }) {
  const { originalLineCount, cleanedLineCount } = result;
  return (
    <Detail.Metadata>
      <Detail.Metadata.TagList title="Reduction">
        <Detail.Metadata.TagList.Item text={`${result.reductionPercent}% rinsed`} color={Color.Green} />
      </Detail.Metadata.TagList>
      <Detail.Metadata.Separator />
      <Detail.Metadata.Label text={`${result.original.length} → ${result.cleaned.length}`} title="Characters" />
      <Detail.Metadata.Label text={`${originalLineCount} → ${cleanedLineCount}`} title="Lines" />
    </Detail.Metadata>
  );
}

function CleanActions({ onCopy }: { onCopy: () => void }) {
  return (
    <ActionPanel>
      <Action
        icon={Icon.Clipboard}
        onAction={onCopy}
        shortcut={{ macOS: { modifiers: ["cmd"], key: "return" }, Windows: { modifiers: ["ctrl"], key: "return" } }}
        title="Copy to Clipboard"
      />
    </ActionPanel>
  );
}

export default function CleanAndReview() {
  const result = useClipboardClean();
  const { pop } = useNavigation();

  if (!result) {
    return <Detail isLoading />;
  }

  const copyAndClose = async () => {
    await Clipboard.copy(result.cleaned);
    pop();
    await showHUD(buildHudText(result.reductionPercent));
  };

  return (
    <Detail
      markdown={buildMarkdown(result)}
      metadata={<CleanMetadata result={result} />}
      actions={<CleanActions onCopy={copyAndClose} />}
    />
  );
}
