export type RpcRequest={id:string;method:string;params?:unknown};
export type RpcResponse={id:string;result?:unknown;error?:{code:string;message:string}};
export const METHODS={projectOpen:'project/open',projectSave:'project/save',hdlGenerate:'hdl/generate',toolRun:'tool/run'} as const;
