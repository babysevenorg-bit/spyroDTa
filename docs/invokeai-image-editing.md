# InvokeAI image editing

Spyro's `edit_image` chat tool handles simple white portrait backgrounds locally. More creative image-to-image edits can use an optional InvokeAI server; Spyro does not bundle InvokeAI, its models, or a GPU runtime.

## White portrait backgrounds

Attach a portrait and ask Spyro to change its background to white. Spyro uses the Apache-2.0 Xenova MODNet model locally and composites the result over white. The model downloads on the first request and is cached for later edits. The photo stays on the machine; MODNet is designed for people and portraits, so it may not isolate every object equally well.

## InvokeAI requirements for generative edits

- InvokeAI running at `http://127.0.0.1:9090` (or set `SPYRO_INVOKEAI_URL`).
- An installed InvokeAI model and a tested, executable image-to-image workflow graph.
- If InvokeAI multi-user mode is enabled, set `SPYRO_INVOKEAI_TOKEN` to its bearer token.
- A project-local graph file at `.spyro/invokeai-edit-graph.json`.

Set environment variables before starting Spyro:

```sh
SPYRO_INVOKEAI_URL=http://127.0.0.1:9090
SPYRO_INVOKEAI_TOKEN=your-token-if-required
```

## Prepare the edit graph

InvokeAI's API executes graph JSON through its queue API. It does not execute a saved workflow record directly. Build and test an image-to-image graph in InvokeAI first, then save a copy of its executable graph as `.spyro/invokeai-edit-graph.json` in the Spyro project.

The graph must have the normal executable shape (`id`, `nodes`, `edges`) and include these placeholders as string values in the relevant node inputs:

- `{{PROMPT}}` in the positive edit prompt input.
- `{{REFERENCE_IMAGE}}` in the image input, usually within an image reference object such as `{ "image_name": "{{REFERENCE_IMAGE}}" }`.

Spyro replaces those values for each chat request, uploads the currently attached image to InvokeAI, enqueues the graph, waits for the result, and saves the returned image under `assets/edited/` for inline display in chat. Keep model and sampler settings in the graph you have already tested in InvokeAI.

InvokeAI's API docs describe the graph queue, polling, image upload, and image download endpoints: [Workflow Execution API](https://invoke-ai.github.io/InvokeAI-7/development/guides/workflow-api/) and [Multi-User API Guide](https://invoke-ai.github.io/InvokeAI-7/configuration/multi-user-mode/api-guide/).

## Use InvokeAI for other edits

Attach a PNG, JPEG, or WebP image in Spyro chat and ask for a generative edit, for example: “Turn this portrait into a warm watercolor while keeping the person's face recognizable.” The edited image is returned directly in chat and also saved in the project.

If no graph is configured, Spyro explains the missing file and required placeholders. InvokeAI needs the right model family for the requested operation; some models support only text-to-image and cannot edit an existing image.
