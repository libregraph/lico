/*
 * Copyright 2026 Kopano and its licensors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 */

package ldap

import (
	"slices"
	"testing"

	"github.com/go-ldap/ldap/v3"
	"github.com/sirupsen/logrus"

	"github.com/libregraph/lico/config"
)

const (
	testLDAPURI    = "ldap://example.com"
	testBaseDN     = "dc=example,dc=com"
	testAlice      = "alice"
	testAliceEmail = "alice@example.com"
)

func newTestBackend(t *testing.T, login, filter string) *LDAPIdentifierBackend {
	t.Helper()
	b, err := NewLDAPIdentifierBackend(&config.Config{Logger: logrus.New()}, nil,
		testLDAPURI, "", "", testBaseDN, "", filter, nil,
		map[string]string{AttributeLogin: login})
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestLoginFilter(t *testing.T) {
	for _, test := range []struct {
		login, filter, input, want string
	}{
		{"", "", testAlice, "(&(objectClass=inetOrgPerson)(uid=alice))"},
		{"sAMAccountName", "objectClass=user", testAlice, "(&(objectClass=user)(sAMAccountName=alice))"},
		{"uid, mail", "(objectClass=person)", "a*(b)", `(&(objectClass=person)(|(uid=a\2a\28b\29)(mail=a\2a\28b\29)))`},
	} {
		b := newTestBackend(t, test.login, test.filter)
		_, filter := b.baseAndSearchFilterFromUsername(test.input)
		if filter != test.want {
			t.Errorf("login attributes %q: filter = %q, want %q", test.login, filter, test.want)
		}
	}
}

func TestEmptyLoginAttribute(t *testing.T) {
	_, err := NewLDAPIdentifierBackend(&config.Config{Logger: logrus.New()}, nil,
		testLDAPURI, "", "", testBaseDN, "", "", nil,
		map[string]string{AttributeLogin: "uid, ,mail"})
	if err == nil {
		t.Fatal("accepted an empty login attribute")
	}
}

type searchClient struct {
	ldap.Client
	request *ldap.SearchRequest
	entries []*ldap.Entry
}

func (c *searchClient) Search(request *ldap.SearchRequest) (*ldap.SearchResult, error) {
	c.request = request
	entries := c.entries
	if request.SizeLimit > 0 && len(entries) > request.SizeLimit {
		entries = entries[:request.SizeLimit]
	}
	return &ldap.SearchResult{Entries: entries}, nil
}

func TestSingleLoginAttributeUsesFirstValue(t *testing.T) {
	const otherEmail = "other@example.com"
	b := newTestBackend(t, AttributeEmail, "")
	entry := ldap.NewEntry("uid=alice", map[string][]string{
		AttributeEmail: {testAliceEmail, otherEmail},
	})
	client := &searchClient{entries: []*ldap.Entry{entry}}
	if _, err := b.searchUsername(client, testAliceEmail); err != nil {
		t.Fatalf("first mail value: %v", err)
	}
	if _, err := b.searchUsername(client, otherEmail); err == nil {
		t.Fatal("accepted the second mail value for a single login attribute")
	}
}

func TestLoginAliases(t *testing.T) {
	b := newTestBackend(t, "accountName,mail,employeeNumber", "")
	entry := ldap.NewEntry("uid=alice,dc=example,dc=com", map[string][]string{
		"ACCOUNTNAME":    {testAlice},
		"Mail":           {testAliceEmail, "alias@example.com"},
		"employeeNumber": {"42"},
	})
	client := &searchClient{entries: []*ldap.Entry{entry}}
	for _, login := range []string{testAlice, testAliceEmail, "ALIAS@example.com", "42"} {
		got, err := b.searchUsername(client, login)
		if err != nil {
			t.Fatalf("search for %q: %v", login, err)
		}
		user, err := newLdapUser(b.entryIDFromEntry(b.attributeMapping, got), b.attributeMapping, got)
		if err != nil {
			t.Fatal(err)
		}
		if user.Username() != testAlice || user.Subject() != entry.DN || user.Email() != testAliceEmail {
			t.Errorf("login %q returned username %q, subject %q, email %q", login, user.Username(), user.Subject(), user.Email())
		}
	}
	for _, attribute := range b.loginAttributes {
		if !slices.Contains(client.request.Attributes, attribute) {
			t.Errorf("missing %q in requested attributes %v", attribute, client.request.Attributes)
		}
	}
}

func TestRejectInvalidLoginMatches(t *testing.T) {
	b := newTestBackend(t, "uid,mail", "")
	alice := ldap.NewEntry("uid=alice", map[string][]string{AttributeLogin: {testAlice}})
	bob := ldap.NewEntry("uid=bob", map[string][]string{AttributeLogin: {"bob"}, AttributeEmail: {testAlice}})
	for name, entries := range map[string][]*ldap.Entry{
		"ambiguous":        {alice, bob},
		"wrong user":       {ldap.NewEntry("uid=carol", map[string][]string{AttributeLogin: {"carol"}, AttributeName: {testAlice}})},
		"missing username": {ldap.NewEntry("cn=alice", map[string][]string{AttributeEmail: {testAlice}})},
	} {
		if _, err := b.searchUsername(&searchClient{entries: entries}, testAlice); err == nil {
			t.Errorf("accepted %s", name)
		}
	}
}
