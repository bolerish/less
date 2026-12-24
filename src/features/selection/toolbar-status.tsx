import { createRoot } from "react-dom/client";
import { Badge } from "@bolerish/ui/badge";
import { Kbd } from "@bolerish/ui/kbd";
import { getPanelMessage as message } from "~features/record/management-messages";

export function mountToolbarStatus(element: HTMLElement) {
  const root = createRoot(element);
  return {
    render() {
      root.render(
        <>
          <Badge variant="outline">{message("panel_selection_prompt")}</Badge> <Kbd>Shift</Kbd>{" "}
          <span>{message("panel_selection_wider")}</span>
        </>,
      );
    },
    unmount() {
      root.unmount();
    },
  };
}
