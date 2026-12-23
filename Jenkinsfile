pipeline {
  agent any
  options {
    skipDefaultCheckout(true)
    disableConcurrentBuilds()
    timeout(time: 30, unit: 'MINUTES')
    buildDiscarder(logRotator(numToKeepStr: '25'))
  }
  triggers {
    pollSCM('H/5 * * * *')
  }
  stages {
    stage('Checkout staging') {
      steps {
        script {
          def revision = checkout scm
          if (!(revision.GIT_BRANCH in ['origin/staging', 'staging', 'refs/heads/staging'])) {
            error('This job only builds staging.')
          }
          env.IMAGE_TAG = "script-orchard:${revision.GIT_COMMIT}"
        }
        sh '''
          set -eu
          git ls-files | LC_ALL=C sort > .release-tracked
          sed -n 's/^  "\\(.*\\)",\\{0,1\\}$/\\1/p' source-files.json | LC_ALL=C sort > .release-listed
          diff -u .release-tracked .release-listed
          if git ls-files | grep -Eq '^(private/|data/|[.]env($|[.]))|[.](sqlite|zip|tar[.]gz)$'; then
            echo "Unexpected private files in checkout" >&2
            exit 1
          fi
        '''
      }
    }
    stage('Test and build Docker image') {
      steps {
        sh 'docker build --tag "$IMAGE_TAG" .'
      }
    }
    stage('Smoke test') {
      steps {
        sh '''
          set -eu
          docker run -i --rm --network none --read-only --cap-drop=ALL --security-opt=no-new-privileges --tmpfs /data:uid=1000,gid=1000,mode=0700 "$IMAGE_TAG" sh -es < ci/smoke.sh
        '''
        sh 'docker tag "$IMAGE_TAG" script-orchard:staging'
        echo "Tested ${env.IMAGE_TAG} and tagged script-orchard:staging on this Docker host."
      }
    }
    stage('Deploy staging') {
      steps {
        sh 'sh ci/deploy.sh'
      }
    }
  }
}
