// What AWS Lambda gives a function and takes from it, as far as the
// adapter reads and writes it. The shapes are written out here, so that
// nobody needs the types of a platform that they do not run on; the types
// of `@types/aws-lambda` for the same things fit them.

/**
 * An event of payload format 2.0: what a function URL and an HTTP API of
 * API Gateway invoke a function with.
 */
export interface LambdaEvent {
	/** `"2.0"`. */
	version: string;
	/**
	 * The path. A function URL gives it as the client sent it; an HTTP API
	 * gives it decoded.
	 */
	rawPath: string;
	/** The query string as it was sent, without its `?`. */
	rawQueryString: string;
	/** The cookies of the request, each as `name=value`. */
	cookies?: string[];
	/**
	 * The headers, their names in lower case, one that came more than once
	 * joined with commas.
	 */
	headers: Record<string, string | undefined>;
	requestContext: {
		/** The host of the function URL or of the API. */
		domainName?: string;
		http: {
			method: string;
			path?: string;
			protocol?: string;
			/** The address of what connected to AWS. */
			sourceIp?: string;
			userAgent?: string;
		};
		requestId?: string;
		stage?: string;
		timeEpoch?: number;
	};
	/** The body, when the request has one. */
	body?: string;
	/** Whether `body` is in base64. */
	isBase64Encoded?: boolean;
}

/** What a function is given beside its event. */
export interface LambdaContext {
	awsRequestId: string;
	functionName: string;
	functionVersion: string;
	invokedFunctionArn: string;
	memoryLimitInMB: string;
	logGroupName: string;
	logStreamName: string;
	/** How long the function still has for this event. */
	getRemainingTimeInMillis(): number;
}

/** What a function answers an event of payload format 2.0 with. */
export interface LambdaResult {
	statusCode: number;
	headers: Record<string, string>;
	/** Each cookie that the response sets, as a `Set-Cookie` header has it. */
	cookies?: string[];
	body: string;
	isBase64Encoded: boolean;
}

/**
 * The stream that a function with a streamed response writes to. It has
 * what a `Writable` of Node has for writing; this is what the adapter
 * uses of it.
 */
export interface LambdaResponseStream {
	write(chunk: string | Uint8Array): boolean;
	end(): void;
	once(event: string, listener: (...args: any[]) => void): unknown;
	removeListener(event: string, listener: (...args: any[]) => void): unknown;
}

/** The global `awslambda` of Lambda's runtime for Node.js. */
export interface AwsLambdaGlobal {
	streamifyResponse<Handler extends (...args: any[]) => unknown>(
		handler: Handler,
	): Handler;
	HttpResponseStream: {
		from(
			stream: LambdaResponseStream,
			prelude: {
				statusCode: number;
				headers?: Record<string, string>;
				cookies?: string[];
			},
		): LambdaResponseStream;
	};
}
