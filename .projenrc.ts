import { awscdk, github, javascript } from 'projen';
const project = new awscdk.AwsCdkConstructLibrary({
  author: 'Kazuho CryerShinozuka',
  authorAddress: 'malaysia.cryer@gmail.com',
  cdkVersion: '2.150.0',
  defaultReleaseBranch: 'main',
  githubOptions: {
    pullRequestLintOptions: {
      trigger: github.PullRequestLintTrigger.PULL_REQUEST,
    },
  },
  jsiiVersion: '~6.0.0',
  name: 'cdk-iot-core-certificates-v3',
  packageManager: javascript.NodePackageManager.YARN_CLASSIC,
  projenrcTs: true,
  repositoryUrl: 'https://github.com/badmintoncryer/cdk-iot-core-certificates-v3.git',
  keywords: ['aws', 'cdk', 'iot', 'aws-cdk'],
  gitignore: ['*.js', '*.d.ts', '!test/.*.snapshot/**/*', '.tmp'],
  description: 'CDK Construct for AWS IoT Core certificates and things',
  devDeps: [
    // Used only by the Lambda handler unit tests; the handler is bundled separately under lambda/.
    '@aws-sdk/client-iot',
    '@aws-sdk/client-s3',
    '@types/aws-lambda',
    '@aws-cdk/integ-runner@2.150.0-alpha.0',
    '@aws-cdk/integ-tests-alpha@2.150.0-alpha.0',
  ],
  releaseToNpm: true,
  packageName: 'cdk-iot-core-certificates-v3',
  npmTrustedPublishing: true,
  workflowNodeVersion: '26',
  publishToPypi: {
    distName: 'cdk-iot-core-certificates-v3',
    module: 'cdk_iot_core_certificates_v3',
    trustedPublishing: true,
  },
});
// Ship only the bundled Lambda code, not the Lambda sources or its node_modules.
project.npmignore?.addPatterns('/lambda/*', '!/lambda/build/');
project.projectBuild.compileTask.prependExec('npm ci && npm run build', {
  cwd: 'lambda',
});
project.projectBuild.testTask.exec(
  'yarn tsc -p test/tsconfig.json --noEmit false --outDir . && yarn integ-runner',
);
project.addTask('convert-hardlink', {
  exec: "find . -type f -links +1 -exec cp -f {} {}.tmp ';' -exec mv {}.tmp {} ';'",
});
const packageJsTask = project.tasks.tryFind('package:js');
const task = project.tasks.tryFind('convert-hardlink');
if (packageJsTask && task) {
  packageJsTask.prependSpawn(task);
}
project.synth();
