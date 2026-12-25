import React from "react";
import { View } from "react-native";
import Svg, { Path, Rect, Circle } from "react-native-svg";
import { laneGlyph, type WorkLane } from "pentacle-chat-core";
import { resolveLaneIcon } from "../../services/workLanes";
import { Tokens } from "@/constants/Colors";
const p = Tokens.palette;
/** A lane's or project's symbol, drawn from the shared table; one it does not know draws the table's fallback. */
export default function LaneIcon({
  lane,
  size = 24,
  color = p.text,
}: {
  lane: Pick<WorkLane, "icon">;
  size?: number;
  color?: string;
}) {
  const key = resolveLaneIcon(lane);
  return (
    <View
      testID={`lane-icon-${key}`}
      style={{
        width: size,
        height: size,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={color}
        strokeWidth={1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {laneGlyph(key).map(([kind, shape], index) =>
          typeof shape === "string" ? (
            <Path key={index} d={shape} />
          ) : kind === "rect" ? (
            <Rect key={index} {...shape} />
          ) : (
            <Circle key={index} {...shape} />
          ),
        )}
      </Svg>
    </View>
  );
}
