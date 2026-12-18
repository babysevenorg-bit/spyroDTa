declare module "mammoth" {
  export interface MammothMessage {
    type: string;
    message: string;
  }
  export interface MammothResult {
    value: string;
    messages: MammothMessage[];
  }
  export function convertToHtml(input: { buffer: Buffer } | { path: string }): Promise<MammothResult>;
  export function extractRawText(input: { buffer: Buffer } | { path: string }): Promise<MammothResult>;
  const mammoth: { convertToHtml: typeof convertToHtml; extractRawText: typeof extractRawText };
  export default mammoth;
}
