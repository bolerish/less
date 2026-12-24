import * as stylex from "@stylexjs/stylex";
import {
  colorVars,
  radiusVars,
  shadowVars,
  sizeVars,
  spacingVars,
  typo,
} from "@bolerish/tokens/semantic.stylex";
import { Badge } from "@bolerish/ui/badge";
import { Button } from "@bolerish/ui/button";
import { Kbd, KbdGroup } from "@bolerish/ui/kbd";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@bolerish/ui/tooltip";
import { ArrowCounterClockwiseIcon, ArrowFatUpIcon, XIcon } from "@phosphor-icons/react";
import type { PanelMessage } from "~features/record/management-messages";
import { useLanguage } from "~shared/locale/use-locale";
import { usePanelMessage } from "~shared/locale/use-panel-message";

interface ToolbarViewProps {
  count: number;
  hasUndo: boolean;
  error: PanelMessage | null;
  portalContainer: HTMLElement;
  onUndo: () => void;
  onClose: () => void;
}

// Mirrors the surface of the upcoming @bolerish/ui FloatingToolbar; replace once it ships.
export function ToolbarView({
  count,
  hasUndo,
  error,
  portalContainer,
  onUndo,
  onClose,
}: ToolbarViewProps) {
  // The hook re-renders on language changes; React Compiler would otherwise reuse stale copy.
  const message = usePanelMessage();
  const actions = [
    {
      part: "undo",
      label: message("panel_selection_undo"),
      Icon: ArrowCounterClockwiseIcon,
      keys: ["Ctrl", "Shift", "Z"],
      shortcut: "Control+Shift+Z",
      visible: hasUndo,
      onClick: onUndo,
    },
    {
      part: "close",
      label: message("panel_selection_close"),
      Icon: XIcon,
      keys: ["Esc"],
      shortcut: "Escape",
      visible: true,
      onClick: onClose,
    },
  ];

  return (
    <TooltipProvider>
      <div {...stylex.props(styles.root)}>
        <span
          data-part="state"
          role={error ? "alert" : undefined}
          title={message("panel_selection_keys")}
          {...stylex.props(styles.state)}
        >
          {error ? message(error) : <SelectionState count={count} />}
        </span>
        <span {...stylex.props(styles.separator)} />
        <span
          data-part="hint"
          title={message("panel_selection_keys")}
          {...stylex.props(styles.hint)}
        >
          <Kbd>
            <ArrowFatUpIcon aria-hidden="true" />
            <span {...stylex.props(styles.screenReaderOnly)}>Shift</span>
          </Kbd>{" "}
          <span>{message("panel_selection_wider")}</span>
        </span>
        <span {...stylex.props(styles.separator)} />
        {actions
          .filter(({ visible }) => visible)
          .map(({ part, label, Icon, keys, shortcut, onClick }) => (
            <Tooltip key={part}>
              <TooltipTrigger
                render={
                  <Button variant="ghost" shape="square" xstyle={styles.button}>
                    <Icon aria-hidden="true" />
                  </Button>
                }
                data-part={part}
                aria-label={label}
                aria-keyshortcuts={shortcut}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  onClick();
                }}
              />
              {/* Clears the toolbar edge, which sits above the trigger. */}
              <TooltipContent portalContainer={portalContainer} sideOffset={12}>
                <span {...stylex.props(styles.tooltip)}>
                  {label}
                  <KbdGroup>
                    {keys.map((key) => (
                      <Kbd key={key}>{key}</Kbd>
                    ))}
                  </KbdGroup>
                </span>
              </TooltipContent>
            </Tooltip>
          ))}
      </div>
    </TooltipProvider>
  );
}

function SelectionState({ count }: { count: number }) {
  const message = usePanelMessage();
  const language = useLanguage();
  if (count === 0) return message("panel_selection_prompt");
  const formatted = new Intl.NumberFormat(language).format(count);
  const sentence = message(
    new Intl.PluralRules(language).select(count) === "one"
      ? "panel_selection_count_one"
      : "panel_selection_count_other",
    [formatted],
  );
  return (
    <>
      <span aria-hidden="true" {...stylex.props(styles.count)}>
        {message("panel_selection_hidden")}
        {/* Badge only accepts placement styles through xstyle. */}
        <Badge variant="primary" style={badgeStyle}>
          {formatted}
        </Badge>
      </span>
      <span {...stylex.props(styles.screenReaderOnly)}>{sentence}</span>
    </>
  );
}

// Holds two digits, so the centered toolbar does not shift as the count grows.
const badgeStyle = { minWidth: 36 };

const styles = stylex.create({
  root: {
    display: "flex",
    alignItems: "center",
    gap: spacingVars.space0_5,
    boxSizing: "border-box",
    minWidth: 0,
    padding: spacingVars.space1,
    backgroundColor: colorVars.bgRaised,
    color: colorVars.fgPrimary,
    borderRadius: radiusVars.xl,
    borderWidth: sizeVars.stroke,
    borderStyle: "solid",
    borderColor: colorVars.strokeDefault,
    boxShadow: shadowVars.floating,
    fontFamily: typo.fontFamilyBody,
    fontSize: typo.fontSizeSm,
    fontWeight: typo.fontWeightMedium,
    lineHeight: typo.lineHeightNormal,
    whiteSpace: "normal",
    pointerEvents: "auto",
  },
  state: { paddingInline: spacingVars.space3 },
  count: {
    display: "inline-flex",
    alignItems: "center",
    gap: spacingVars.space3,
    fontVariantNumeric: "tabular-nums",
  },
  screenReaderOnly: {
    position: "absolute",
    width: 1,
    height: 1,
    overflow: "hidden",
    clipPath: "inset(50%)",
    whiteSpace: "nowrap",
  },
  separator: {
    flexShrink: 0,
    width: sizeVars.stroke,
    height: sizeVars.iconMd,
    marginInline: spacingVars.space1,
    backgroundColor: colorVars.strokeDefault,
  },
  hint: {
    display: "inline-flex",
    alignItems: "center",
    gap: spacingVars.space3,
    paddingInline: spacingVars.space3,
    color: colorVars.fgSecondary,
    fontWeight: typo.fontWeightRegular,
  },
  button: { flexShrink: 0 },
  tooltip: { display: "inline-flex", alignItems: "center", gap: spacingVars.space2 },
});
