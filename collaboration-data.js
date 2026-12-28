(() => {
  'use strict';
  const partners = document.getElementById('collaboration-partners');
  const venues = document.getElementById('collaboration-venues');
  const people = document.getElementById('collaboration-people');
  const node = (tag, text, cls) => {
    const element = document.createElement(tag);
    if (text != null) element.textContent = text;
    if (cls) element.className = cls;
    return element;
  };
  UAADContent.loadCollaborators().then(data => {
    partners.replaceChildren(...data.partners.map(name => node('span', name)));
    venues.replaceChildren(...data.venues.map(name => node('span', name)));
    people.replaceChildren(...data.people.map(group => {
      const wrapper = node('div', null, 'people-group');
      const list = node('ul');
      list.append(...group.names.map(name => node('li', name)));
      wrapper.append(node('h3', group.role), list);
      return wrapper;
    }));
  }).catch(() => {
    partners.textContent = 'Collaborator information could not be loaded. Please refresh.';
  });
})();
