export interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  client?: boolean;
  readOnly?: boolean;
  destructive?: boolean;
}

export const intParam = (description: string) => ({ type: "integer", description });

export function areaSchemaProperties(
  maxTiles = 16,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    x: intParam("West edge tile x"),
    z: intParam("North edge tile z"),
    width: intParam(`Tiles east-west, 1-${maxTiles} (default 1)`),
    depth: intParam(`Tiles north-south, 1-${maxTiles} (default 1)`),
    ...extra,
  };
}
