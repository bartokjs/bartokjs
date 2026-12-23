// What AWS Lambda gives a function and takes from it, as far as the
// adapter reads and writes it. The shapes are written out here, so that
// nobody needs the types of a platform that they do not run on; the types
// of `@types/aws-lambda` for the same things fit them.

/**
 * Event of payload format 2.0. Function URLs and HTTP APIs of API Gateway
 * invoke a function with this event.
 */
export interface LambdaEvent {
	/** `"2.0"`. */
	version: string;
	/**
	 * Request path. A function URL sends the path as the client sent it. An
	 * HTTP API sends it decoded.
	 */
	rawPath: string;
	/** Query string as the client sent it, without the leading `?`. */
	rawQueryString: string;
	/** The request's cookies, each as `name=value`. */
	cookies?: string[];
	/**
	 * Request headers, with lowercase names. The values of a header that
	 * the request has more than once are joined with commas.
	 */
	headers: Record<string, string | undefined>;
	requestContext: {
		/** Host name of the function URL or the API. */
		domainName?: string;
		http: {
			method: string;
			path?: string;
			protocol?: string;
			/** IP address of the peer that connected to AWS. */
			sourceIp?: string;
			userAgent?: string;
		};
		requestId?: string;
		stage?: string;
		timeEpoch?: number;
	};
	/** Request body, if the request has one. */
	body?: string;
	/** Whether `body` is Base64-encoded. */
	isBase64Encoded?: boolean;
}

/** Context object that Lambda passes to a function with its event. */
export interface LambdaContext {
	awsRequestId: string;
	functionName: string;
	functionVersion: string;
	invokedFunctionArn: string;
	memoryLimitInMB: string;
	logGroupName: string;
	logStreamName: string;
	/** Returns the milliseconds that remain before the invocation times out. */
	getRemainingTimeInMillis(): number;
}

/** Result that a function returns for an event of payload format 2.0. */
export interface LambdaResult {
	statusCode: number;
	headers: Record<string, string>;
	/** Cookies that the response sets, each as a `Set-Cookie` value. */
	cookies?: string[];
	body: string;
	isBase64Encoded: boolean;
}

/**
 * Response stream of a function that streams its response. It has the
 * writing methods of Node's `Writable`. Only the methods that the adapter
 * uses are declared here.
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
