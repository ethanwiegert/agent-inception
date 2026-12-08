export interface ToolDef {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
  client?: boolean;
}

export const intParam = (description: string) => ({ type: "integer", description });

export function areaSchemaProperties(
  maxTiles = 16,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    x: intParam("West edge of the area (x grows east)."),
    z: intParam("North edge of the area (z grows south)."),
    width: { ...intParam("Tiles along x, default 1."), minimum: 1, maximum: maxTiles },
    depth: { ...intParam("Tiles along z, default 1."), minimum: 1, maximum: maxTiles },
    ...extra,
  };
}
