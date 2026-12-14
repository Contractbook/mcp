import { HttpClient } from "./base-client.js";

export interface DocumentSignee {
  full_name?: string | null;
  email?: string | null;
  signed_at?: string | null;
}

export interface DocumentParty {
  name?: string | null;
  reference?: string | null;
  signees?: DocumentSignee[];
}

export interface DocumentOwner {
  id?: string;
  full_name?: string;
  email?: string;
}

export interface DocumentPreview {
  id?: string;
  title?: string;
  state?: string;
  type?: string;
  tags?: string[];
  created_at?: string;
  updated_at?: string;
  signed_at?: string | null;
  owner?: DocumentOwner;
  parties?: DocumentParty[];
  workspace?: DocumentWorkspace | null;
}

export interface PaginationMeta {
  cursor?: string | null;
}

export interface ListDocumentsResponse {
  documents?: DocumentPreview[];
  pagination_meta?: PaginationMeta;
}

export interface SearchParty {
  full_name?: string | null;
  email?: string | null;
  signed_at?: string | null;
}

export interface SearchSnippets {
  snippets?: string[];
  remaining_count?: string;
}

export interface SearchDocument {
  id?: string;
  title?: string;
  state?: string;
  type?: string;
  created_at?: string;
  updated_at?: string;
  owner?: DocumentOwner;
  parties?: SearchParty[];
  search_snippets?: SearchSnippets;
  search_matched_attachments?: unknown[];
}

export interface SearchDocumentsResponse {
  documents?: SearchDocument[];
  pagination_meta?: PaginationMeta;
}

export interface UploadedFileContent {
  id?: string;
  text_markup?: string | null;
  ocr_status?: string | null;
}

export interface DocumentContentResponse {
  document?: {
    markdown?: string;
    uploaded_files?: UploadedFileContent[];
  };
}

export interface TemplateLocation {
  id?: string;
  name?: string;
  type?: string;
}

export interface TemplatePreview {
  id?: string;
  title?: string | null;
  description?: string;
  language?: string;
  slug?: string | null;
  owned?: boolean;
  owner_id?: string;
  location?: TemplateLocation;
  created_at?: string;
  updated_at?: string;
}

export interface ListTemplatesResponse {
  templates?: TemplatePreview[];
}

export interface TemplateDataFieldConfig {
  label?: string | null;
  options?: string[];
}

export interface TemplateDataFieldFormatting {
  grouping?: string | null;
  fractional?: boolean | null;
  date?: string | null;
}

export interface TemplateDataField {
  id?: string;
  name?: string;
  type?: string;
  value?: string | null;
  description?: string | null;
  required?: boolean;
  config?: TemplateDataFieldConfig;
  formatting?: TemplateDataFieldFormatting | null;
}

export interface TemplateAttachment {
  original?: string;
  preview?: string[];
}

export interface TemplateDetails extends TemplatePreview {
  data_fields?: TemplateDataField[];
  default_message?: string;
  attachments?: TemplateAttachment[];
  company_logo_url?: string | null;
}

export interface GetTemplateResponse {
  template?: TemplateDetails;
}

export interface DocumentCreateSignee {
  full_name?: string;
  email?: string;
  title?: string;
  order?: number;
  signature_verification_methods?: string[];
}

export interface DocumentCreateParty {
  type?: string;
  name?: string;
  reference?: string;
  address?: string;
  number?: string;
  signees?: DocumentCreateSignee[];
}

export interface DocumentCreateDataField {
  name: string;
  type: string;
  value: string;
  id?: string;
  description?: string;
  required?: boolean;
  config?: Record<string, unknown>;
}

export interface DocumentCreateAttachment {
  original: string;
  filename?: string;
  preview?: string[];
}

export interface DocumentCreateDynamicTable {
  attrs: {
    id: string;
    columns: string[];
    rows: string[][];
  };
}

export interface DocumentCreateAttributes {
  title?: string;
  language?: string;
  tags?: string[];
  parties?: DocumentCreateParty[];
  data_fields?: DocumentCreateDataField[];
  message?: { content?: string };
  attachments?: DocumentCreateAttachment[];
  attachments_signed_separately?: boolean;
  company_logo_url?: string;
  signing_order_mode?: string;
  to_be_signed_by?: string;
  dynamic_tables?: DocumentCreateDynamicTable[];
}

export interface CreateDocumentRequest {
  document: DocumentCreateAttributes;
}

export interface CreatedDocumentSignee {
  full_name?: string | null;
  email?: string | null;
  title?: string | null;
  order?: number;
}

export interface CreatedDocumentParty {
  type?: string;
  name?: string | null;
  reference?: string | null;
  signees?: CreatedDocumentSignee[];
}

export interface CreatedDocument {
  id?: string;
  title?: string;
  state?: string;
  type?: string;
  language?: string;
  tags?: string[];
  created_at?: string;
  updated_at?: string;
  signing_order_mode?: string;
  to_be_signed_by?: string;
  source_template_id?: string;
  parties?: CreatedDocumentParty[];
  data_fields?: TemplateDataField[];
  workspace?: DocumentWorkspace | null;
}

export interface DocumentWorkspace {
  id: string;
  name: string;
  permissions: string[];
}

export interface CreateDocumentResponse {
  document?: CreatedDocument;
}

export type GetDocumentResponse = CreateDocumentResponse;

export interface SpaceAncestor {
  id?: string;
  name?: string;
}

export interface SpaceNode {
  id?: string;
  name?: string;
  type?: string;
  /** The company the space belongs to; only newer API versions return it on tree nodes. */
  company_id?: string | null;
  parent_id?: string | null;
  children_count?: number;
  is_external?: boolean;
  allowed_permissions?: string[];
  ancestors?: SpaceAncestor[];
}

export interface Space {
  id?: string;
  name?: string;
  type?: string;
  parent_id?: string | null;
  root_id?: string | null;
  company_id?: string | null;
  is_being_moved?: boolean;
}

export interface CurrentUserResponse {
  user?: { company_id?: string | null };
}

/** The most spaces a name search returns; the API allows no more. */
export const SPACE_SEARCH_LIMIT = 100;

export class ContractbookClient extends HttpClient {
  async listDocuments(params: Record<string, string | string[]>): Promise<ListDocumentsResponse> {
    const response = await this.request<ListDocumentsResponse>({
      url: "v3/documents",
      method: "GET",
      params,
    });
    return response.data;
  }

  async searchDocuments(
    params: Record<string, string | string[]>,
  ): Promise<SearchDocumentsResponse> {
    const response = await this.request<SearchDocumentsResponse>({
      url: "documents/search",
      method: "GET",
      params,
    });
    return response.data;
  }

  async getDocumentContent(id: string, signal?: AbortSignal): Promise<DocumentContentResponse> {
    const response = await this.request<DocumentContentResponse>({
      url: `documents/${id}/markdown`,
      method: "GET",
      signal,
    });
    return response.data;
  }

  async getDocument(id: string, signal?: AbortSignal): Promise<GetDocumentResponse> {
    const response = await this.request<GetDocumentResponse>({
      url: `v3/documents/${id}`,
      method: "GET",
      signal,
    });
    return response.data;
  }

  async listTemplates(params: Record<string, string | string[]>): Promise<ListTemplatesResponse> {
    const response = await this.request<ListTemplatesResponse>({
      url: "v3/templates",
      method: "GET",
      params,
    });
    return response.data;
  }

  async getTemplate(id: string): Promise<GetTemplateResponse> {
    const response = await this.request<GetTemplateResponse>({
      url: `v3/templates/${id}`,
      method: "GET",
    });
    return response.data;
  }

  async createDocumentFromTemplate(
    id: string,
    body: CreateDocumentRequest,
  ): Promise<CreateDocumentResponse> {
    const response = await this.request<CreateDocumentResponse>({
      url: `v3/templates/${id}/create_document`,
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return response.data;
  }

  async getCurrentUser(signal?: AbortSignal): Promise<CurrentUserResponse> {
    const response = await this.request<CurrentUserResponse>({
      url: "user",
      method: "GET",
      signal,
    });
    return response.data;
  }

  async listRootSpaces(signal?: AbortSignal): Promise<SpaceNode[]> {
    const response = await this.request<SpaceNode[]>({
      url: "workspaces/tree",
      method: "GET",
      params: { type: "document" },
      signal,
    });
    return response.data;
  }

  async listChildSpaces(parentId: string, signal?: AbortSignal): Promise<SpaceNode[]> {
    const response = await this.request<SpaceNode[]>({
      url: `workspaces/${parentId}/children`,
      method: "GET",
      signal,
    });
    return response.data;
  }

  async searchSpaces(query: string, signal?: AbortSignal): Promise<SpaceNode[]> {
    const response = await this.request<SpaceNode[]>({
      url: "workspaces/search",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "document", query, page_size: SPACE_SEARCH_LIMIT }),
      signal,
    });
    return response.data;
  }

  /** The space and the spaces above it, top first. */
  async listSpaceAncestors(id: string, signal?: AbortSignal): Promise<SpaceNode[]> {
    const response = await this.request<SpaceNode[]>({
      url: `workspaces/${id}/ancestors`,
      method: "GET",
      signal,
    });
    return response.data;
  }

  async getSpace(id: string, signal?: AbortSignal): Promise<Space> {
    const response = await this.request<Space>({ url: `workspaces/${id}`, method: "GET", signal });
    return response.data;
  }

  async createSpace(name: string, parentId?: string, signal?: AbortSignal): Promise<Space> {
    const response = await this.request<Space>({
      url: "workspaces",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspace: {
          name,
          type: "document",
          ...(parentId ? { parent_workspace_id: parentId } : {}),
        },
      }),
      signal,
    });
    return response.data;
  }

  async renameSpace(id: string, name: string, signal?: AbortSignal): Promise<Space> {
    const response = await this.request<Space>({
      url: `workspaces/${id}`,
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspace: { name } }),
      signal,
    });
    return response.data;
  }

  async deleteSpace(id: string, signal?: AbortSignal): Promise<void> {
    await this.request({ url: `workspaces/${id}`, method: "DELETE", signal });
  }

  async moveSpace(id: string, targetId: string, signal?: AbortSignal): Promise<void> {
    await this.request({
      url: "workspaces/move",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspace_id: id, target_workspace_id: targetId }),
      signal,
    });
  }

  async moveDocumentsToSpace(
    documentIds: string[],
    spaceId: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.request({
      url: "workspaces/documents/move",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ document_ids: documentIds, workspace_id: spaceId }),
      signal,
    });
  }
}
