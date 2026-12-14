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

export interface Form {
  id: string;
  title: string;
  slug?: string;
  company?: { id: string; name: string } | null;
  categories?: string[];
}

export interface ListFormsResponse {
  questionnaires?: Form[];
}

export interface AutomationTrigger {
  id?: string;
  automation_id?: string;
  type?: string;
  name?: string | null;
  config?: Record<string, unknown>;
}

export interface AutomationAction {
  id?: string;
  automation_id?: string;
  type?: string;
  action_order?: number;
  name?: string | null;
  config?: Record<string, unknown>;
  list_item_resolvers?: Record<string, unknown>;
}

export interface Automation {
  id?: string;
  name?: string;
  published?: boolean;
  unpublish_reason?: string | null;
  total_runs?: number;
  last_execution_status?: string | null;
  inserted_at?: string;
  updated_at?: string;
  trigger?: AutomationTrigger | null;
  actions?: AutomationAction[];
}

export interface ListAutomationsResponse {
  automations?: Automation[];
}

export interface AutomationActionRun {
  id?: string;
  status?: string;
  action_output?: Record<string, unknown> | null;
  execution_details?: Record<string, unknown> | null;
  action?: AutomationAction | null;
}

export interface AutomationRun {
  id?: string;
  automation_id?: string;
  status?: string;
  error_type?: string | null;
  error_details?: Record<string, unknown> | null;
  trigger?: AutomationTrigger | null;
  trigger_input?: Record<string, unknown> | null;
  trigger_output?: Record<string, unknown> | null;
  trigger_execution_details?: Record<string, unknown> | null;
  action_history?: AutomationActionRun[];
  inserted_at?: string;
  updated_at?: string;
}

export interface ListAutomationRunsResponse {
  automation_history?: AutomationRun[];
}

export interface AutomationActionsResponse {
  actions?: AutomationAction[];
}

export interface AutomationVariable {
  id?: string;
  type?: string;
  label?: string | null;
  placeholder?: string;
  source?: string;
  options?: { id?: string; value?: string; label?: string | null }[];
  properties?: { id?: string; type?: string; label?: string | null }[];
  variables?: AutomationVariable[];
}

export interface AutomationStepVariables {
  id?: string;
  entity?: string;
  type?: string;
  name?: string | null;
  variables?: AutomationVariable[];
}

export interface AutomationVariablesResponse {
  variables?: AutomationStepVariables[];
}

export interface CreateAutomationTriggerRequest {
  type: string;
  name?: string;
  config: Record<string, unknown>;
}

export interface CreateAutomationActionRequest {
  type: string;
  action_order: number;
  name?: string;
  config?: Record<string, unknown>;
  list_item_resolvers?: Record<string, unknown>;
}

export interface UpdateAutomationActionRequest {
  name?: string;
  config?: Record<string, unknown>;
  list_item_resolvers?: Record<string, unknown>;
}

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

  /** Forms the user can build automations on; the API calls them questionnaires. */
  async listForms(): Promise<ListFormsResponse> {
    const response = await this.request<ListFormsResponse>({
      url: "drafter/automations/questionnaires",
      method: "GET",
    });
    return response.data;
  }

  /** The automations of the API key's user; the API does not list a colleague's. */
  async listAutomations(): Promise<ListAutomationsResponse> {
    const response = await this.request<ListAutomationsResponse>({
      url: "automations",
      method: "GET",
    });
    return response.data;
  }

  /** The API returns the 100 most recent runs, newest first, and no more. */
  async listAutomationRuns(automationId: string): Promise<ListAutomationRunsResponse> {
    const response = await this.request<ListAutomationRunsResponse>({
      url: `automations/${automationId}/history`,
      method: "GET",
    });
    return response.data;
  }

  async getAutomationRun(automationId: string, runId: string): Promise<AutomationRun> {
    const response = await this.request<AutomationRun>({
      url: `automations/${automationId}/history/${runId}`,
      method: "GET",
    });
    return response.data;
  }

  async getAutomation(id: string): Promise<Automation> {
    const response = await this.request<Automation>({
      url: `automations/${id}`,
      method: "GET",
    });
    return response.data;
  }

  async createAutomation(name: string): Promise<Automation> {
    const response = await this.request<Automation>({
      url: "automations",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name }),
    });
    return response.data;
  }

  async deleteAutomation(id: string): Promise<void> {
    await this.request({ url: `automations/${id}`, method: "DELETE" });
  }

  async createAutomationTrigger(
    automationId: string,
    body: CreateAutomationTriggerRequest,
  ): Promise<AutomationTrigger> {
    const response = await this.request<AutomationTrigger>({
      url: `automations/${automationId}/triggers`,
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return response.data;
  }

  async createAutomationAction(
    automationId: string,
    body: CreateAutomationActionRequest,
  ): Promise<AutomationActionsResponse> {
    const response = await this.request<AutomationActionsResponse>({
      url: `automations/${automationId}/actions`,
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return response.data;
  }

  async updateAutomationAction(
    automationId: string,
    actionId: string,
    body: UpdateAutomationActionRequest,
  ): Promise<AutomationActionsResponse> {
    const response = await this.request<AutomationActionsResponse>({
      url: `automations/${automationId}/actions/${actionId}`,
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return response.data;
  }

  async getAutomationVariables(
    automationId: string,
    actionId: string,
  ): Promise<AutomationVariablesResponse> {
    const response = await this.request<AutomationVariablesResponse>({
      url: `automations/${automationId}/variables/${actionId}`,
      method: "GET",
    });
    return response.data;
  }
}
