export default {
  manifest: {
    id: "example.estimates",
    name: "Studio Rzeka • Estymacja",
    version: "0.1.0",
    apiVersion: "1.22",
    permissions: ["data.write"],
  },
  async onload(context) {
    await context.data.types.upsert("task", JSON.stringify({ fields: { storyPoints: { type: "number" } } }));
  },
};
