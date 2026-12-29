import type { PanelMessage } from "../../shared/locale/messages";

export interface ProductUpdate {
  version: string;
  date: string;
  status: "unreleased" | "released";
  titleKey: PanelMessage;
  changeKeys: readonly PanelMessage[];
}

export const productUpdates: readonly ProductUpdate[] = [
  {
    version: "1.2.4",
    date: "2026-12-28",
    status: "released",
    titleKey: "panel_release_1_2_4_title",
    changeKeys: [
      "panel_release_1_2_4_change_1",
      "panel_release_1_2_4_change_2",
      "panel_release_1_2_4_change_3",
      "panel_release_1_2_4_change_4",
      "panel_release_1_2_4_change_5",
      "panel_release_1_2_4_change_6",
      "panel_release_1_2_4_change_7",
    ],
  },
  {
    version: "1.2.3",
    date: "2026-12-24",
    status: "released",
    titleKey: "panel_release_1_2_3_title",
    changeKeys: [
      "panel_release_1_2_3_change_1",
      "panel_release_1_2_3_change_2",
      "panel_release_1_2_3_change_3",
    ],
  },
  {
    version: "1.2.2",
    date: "2026-11-19",
    status: "released",
    titleKey: "panel_release_1_2_2_title",
    changeKeys: [
      "panel_release_1_2_2_change_1",
      "panel_release_1_2_2_change_2",
      "panel_release_1_2_2_change_3",
      "panel_release_1_2_2_change_4",
      "panel_release_1_2_2_change_5",
      "panel_release_1_2_2_change_6",
    ],
  },
  {
    version: "1.2.1",
    date: "2026-11-17",
    status: "released",
    titleKey: "panel_release_1_2_1_title",
    changeKeys: ["panel_release_1_2_1_change_1"],
  },
  {
    version: "1.2.0",
    date: "2026-11-15",
    status: "released",
    titleKey: "panel_release_1_2_0_title",
    changeKeys: [
      "panel_release_1_2_0_change_1",
      "panel_release_1_2_0_change_2",
      "panel_release_1_2_0_change_3",
    ],
  },
];
